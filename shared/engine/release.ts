/**
 * The batch's own status and what QA reviews, computed from the step events and the batch events (production
 * approval, QC approval, release or rejection, QA closing a deviation note). Nothing is stored but the events.
 */
import type { Permission } from '../../server/auth.js';
import { findBlock } from '../blocks/index.js';
import type { MasterDoc } from '../master/schema.js';
import { limitedMissing, openSteps, outOfLimits, stepLabel, timers, type StepView, type Timer } from './batch.js';
import { keyId, parseKey, type State, type StepEvent } from './state.js';
import { failed } from './values.js';
import { handWhy, isHand, PROVIDER_NAME, type LinkState, type Source } from './links.js';
import type { Returned } from './stock.js';
import { trainingTyped } from './training.js';

export const BATCH_EVENT_KINDS = ['production_approved', 'qc_approved', 'released', 'rejected', 'deviation_closed', 'exception_closed', 'exception_sent'] as const;
export type BatchEventKind = (typeof BATCH_EVENT_KINDS)[number];
// A batch QA terminated (stopped, not finished) is a rejection with `terminated` (owner, 16 Nov 2026): the record is kept.
// `returns`: what went back to stores unused of each lot the batch used (stock.ts returnsOf).
// `source`: where QC approval's report number came from: an approved CoA of the batch in LIMS, or typed by hand (LIMS off or down).
export interface BatchEvent { id: number; kind: BatchEventKind; payload: { reportNo?: string; note?: number; reason?: string; terminated?: boolean; returns?: Returned[]; source?: Source }; person: number; at: Date }

export const BATCH_STATUSES = ['in production', 'manufacturing complete', 'production approved', 'QC approved', 'released', 'rejected'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export type BatchAction = 'production-approve' | 'qc-approve' | 'release' | 'reject' | 'terminate' | 'close-deviation' | 'close-exception' | 'send-exception';
export const BATCH_ACTIONS: Record<BatchAction, { event: BatchEventKind; permission: Permission; from?: BatchStatus; meaning?: 'production_approved' | 'qc_approved' | 'released' | 'rejected' | 'exception_closed' }> = {
  'production-approve': { event: 'production_approved', permission: 'truebatch_api.batch.supervise', from: 'manufacturing complete', meaning: 'production_approved' },
  'qc-approve': { event: 'qc_approved', permission: 'truebatch_api.qc.approve', from: 'production approved', meaning: 'qc_approved' },
  release: { event: 'released', permission: 'truebatch_api.qa.release', from: 'QC approved', meaning: 'released' },
  reject: { event: 'rejected', permission: 'truebatch_api.qa.release', from: 'QC approved', meaning: 'rejected' },
  // QA stops a batch still in production that cannot be finished, with a reason (TA-21 rows in test/release.test.ts).
  terminate: { event: 'rejected', permission: 'truebatch_api.qa.release', meaning: 'rejected' },
  'close-deviation': { event: 'deviation_closed', permission: 'truebatch_api.qa.release' },
  // Owner decision 20 Nov 2026: a note without a deviation number is closed here (reason, e-signature) or sent to
  // Deviations, once, by a person holding the permission (granted per employee in the platform's register).
  'close-exception': { event: 'exception_closed', permission: 'truebatch_api.exception.decide', meaning: 'exception_closed' },
  'send-exception': { event: 'exception_sent', permission: 'truebatch_api.exception.decide' },
};
/** The batch actions on one deviation note (payload.note): not offered in the batch's own action list. */
export const NOTE_ACTIONS: readonly BatchAction[] = ['close-deviation', 'close-exception', 'send-exception'];
/** The batch events about one deviation note (not a decision on the batch). */
export const NOTE_EVENTS: readonly BatchEventKind[] = ['deviation_closed', 'exception_closed', 'exception_sent'];

/** "Terminated by … at …: reason", with what went back to stores unused of each lot the batch used (screens and PDF). */
/** QC approval's report as the screens and the PDF show it: "QC report COA26001 (LIMS CoA …)" or "… (typed by hand: LIMS not linked)". */
export function qcReportText(p: { reportNo?: string; source?: Source }): string {
  if (!p.reportNo) return '';
  const s = p.source;
  return `QC report ${p.reportNo}${!s ? '' : isHand(s) ? ` (typed by hand: ${handWhy(s)})` : ` (${s.shown})`}`;
}

export function terminatedText<T extends string | Date>(t: { personName: string; at: T; payload: { reason?: string; returns?: Returned[] } }, clock: (at: T) => string): string {
  const back = t.payload.returns ?? [];
  return `Terminated by ${t.personName} at ${clock(t.at)}: ${t.payload.reason ?? ''}${back.length
    ? ` · Back to stores unused: ${back.map((r) => `lot ${r.lot}${r.material ? ` (${r.material})` : ''} ${r.value} ${r.unit}`).join(', ')}; the rest counts as used` : ''}`;
}

/**
 * A note with a reference is a linked deviation. While the Deviations link answers, its status is Deviations' (TA-21):
 * open until closed (or rejected) there. Otherwise it is open until QA closes it by hand with a reason.
 * The number comes back too (owner, 17 Nov 2026): a note written without a number that Deviations filed a deviation
 * from (its deviation_v1.source_ref names the note, deviation_note_v1) is that deviation, read live while the link
 * answers (`filed`). `typed`: the number was typed by hand while the link was off or down.
 */
export interface Deviation { note: number; step: string; reference: string; text: string; open: boolean; by: number | null; closed?: BatchEvent; status?: string; closedAt?: string | null; where?: string;
  filed?: boolean; typed?: boolean }
/** A deviation as read from the Deviations system now (server/links.ts); `number` for one found by the note it was filed from. */
export interface DeviationStatus { status: string; closedAt: string | null; number?: string }
/** The key, in the deviations read, of the deviation filed from a note (its number is not in the note). */
export const filedKey = (note: number) => `note:${note}`;
/** Ended in the Deviations system: closed, rejected, or cancelled by QA as not a deviation (closed_at stays null). */
export const DEVIATION_DONE = ['closed', 'rejected', 'cancelled'];
const DEVIATION_WORDS: Record<string, string> = { classification: 'waiting for classification', investigation: 'under investigation', capa: 'waiting for its CAPA', closure: 'waiting for closure', cancelled: 'cancelled: not a deviation' };
/** A status of the Deviations system in plain words (its workflow step names are not shown as keys). */
export const deviationStatusWords = (s: string) => DEVIATION_WORDS[s] ?? s.replaceAll('_', ' ');
export function deviations(events: readonly StepEvent[], batchEvents: readonly BatchEvent[], read?: ReadonlyMap<string, DeviationStatus> | null): Deviation[] {
  return events.filter((e) => e.kind === 'note').flatMap((e) => {
    const filed = e.payload.reference ? undefined : read?.get(filedKey(e.id));
    const reference = e.payload.reference ?? filed?.number;
    if (!reference) return [];
    const closed = batchEvents.find((b) => b.kind === 'deviation_closed' && b.payload.note === e.id);
    const r = filed ?? read?.get(reference);
    const base = { note: e.id, step: keyId(e), reference, text: e.payload.text ?? '', by: e.person, ...(closed ? { closed } : {}),
      ...(filed ? { filed: true } : {}), ...(isHand(e.payload.source?.reference) ? { typed: true } : {}) };
    return [r ? { ...base, open: !DEVIATION_DONE.includes(r.status), status: r.status, closedAt: r.closedAt } : { ...base, open: !closed }];
  });
}
/**
 * Owner decision 20 Nov 2026: a deviation note written without a number, that Deviations has not filed a deviation from
 * (read live), is an exception of the batch record. It waits for a decision ('open'), is closed here ('closed': reason
 * and e-signature, `decided` holds who, when and why) or is sent to Deviations ('sent': Deviations files it and it then
 * becomes that deviation, found by its source_ref as before).
 */
export interface Exception { note: number; step: string; text: string; by: number | null; at: Date | string; decision: 'open' | 'closed' | 'sent'; decided?: BatchEvent; where?: string }
export function exceptions(events: readonly StepEvent[], batchEvents: readonly BatchEvent[], read?: ReadonlyMap<string, DeviationStatus> | null): Exception[] {
  return events.filter((e) => e.kind === 'note' && !e.payload.reference && !read?.get(filedKey(e.id))).map((e) => {
    const decided = batchEvents.find((b) => (b.kind === 'exception_closed' || b.kind === 'exception_sent') && b.payload.note === e.id);
    return { note: e.id, step: keyId(e), text: e.payload.text ?? '', by: e.person, at: e.at,
      decision: !decided ? 'open' as const : decided.kind === 'exception_closed' ? 'closed' as const : 'sent' as const, ...(decided ? { decided } : {}) };
  });
}
/** An exception's decision in words, as the step, the batch screen, QA's review and the PDF show it. */
export function exceptionText<T extends string | Date>(x: { decision: Exception['decision']; decided?: { personName?: string; at: T; payload: { reason?: string } } }, clock: (at: T) => string): string {
  if (x.decision === 'open') return 'Exception: waits for a decision (close it here or send it to DIVE)';
  const by = x.decided ? `${x.decided.personName ?? ''}, ${clock(x.decided.at)}` : '';
  return x.decision === 'closed' ? `Exception closed here by ${by}: ${x.decided?.payload.reason ?? ''}`
    : `Exception sent to DIVE by ${by}${x.decided?.payload.reason ? ` (“${x.decided.payload.reason}”)` : ''}: waiting to be filed there`;
}

/**
 * A deviation's number and status in words, as the step, the release review and the PDF show it:
 * "DEV-26-0001 · under investigation (Deviations)", "DEV-7 (typed by hand) · open", "… · closed by QA".
 */
export function deviationText(d: Pick<Deviation, 'reference' | 'open' | 'status' | 'filed' | 'typed'>): string {
  const status = d.status !== undefined ? `${deviationStatusWords(d.status)} (DIVE)` : d.open ? 'open' : 'closed by QA';
  return `${deviationNumber(d)} · ${status}`;
}
/** The number, and where it came from when it was not picked from Deviations: typed by hand, or filed there from the note. */
export const deviationNumber = (d: Pick<Deviation, 'reference' | 'filed' | 'typed'>) =>
  `${d.reference}${d.typed ? ' (typed by hand)' : ''}${d.filed ? ' (filed in DIVE from this note)' : ''}`;

/** Every timer that ran over, with the deviation notes made after it (a hold: in the using stage; a check: on it). */
export function lateItems(doc: MasterDoc, events: readonly StepEvent[], now: Date): { timer: Timer; notes: StepEvent[] }[] {
  return timers(doc, events, now).filter((t) => t.state === 'late').map((timer) => ({ timer, notes: timerNotes(events, timer) }));
}
/** The deviation notes written for a timer that ran over: after it ran out, in the stage it holds (a hold time) or on its step. */
export function timerNotes(events: readonly StepEvent[], timer: Timer): StepEvent[] {
  return events.filter((e) => e.kind === 'note' && e.at > timer.at && e.stage === timer.key.stage && (timer.kind === 'hold' || keyId(e) === keyId(timer.key)));
}

const FINISHED = ['done', 'checked', 'not_applicable'];
const STATE_WORDS: Record<State, string> = { waiting: 'is not started', open: 'is not started', in_progress: 'is in progress', done_awaiting_check: 'is waiting for its check', done: 'is done', checked: 'is checked', not_applicable: 'is not applicable' };
const isYield = (doc: MasterDoc, v: StepView) => findBlock(doc.stages[v.key.stage]!.steps[v.key.step]!.block)?.gmp === 'yield';

// QC approves before QA releases, for a packing record too (owner, 15 Nov 2026: "QC signs first").
export interface BatchView { status: BatchStatus; open: string[]; late: string[]; deviations: Deviation[]; exceptions: Exception[]; yieldOut: string[] }

/** The batch status, and what stands in the way of the next signature; `read`: the deviations as Deviations has them now. */
export function batchView(doc: MasterDoc, events: readonly StepEvent[], batchEvents: readonly BatchEvent[], now: Date, read?: ReadonlyMap<string, DeviationStatus> | null): BatchView {
  const { stages, steps } = openSteps(doc, events, now);
  const open = [
    ...steps.filter((s) => !FINISHED.includes(s.state)).map((s) => `${stepLabel(doc, s.key)} ${s.needsResign ? 'needs signing again' : STATE_WORDS[s.state]}`),
    ...stages.filter((s) => !s.closed).map((s) => `Stage ${s.name} is not closed`),
  ];
  const late = lateItems(doc, events, now).filter((l) => !l.notes.length).map((l) => `${l.timer.label} ran over: a deviation note is needed`);
  const devs = deviations(events, batchEvents, read).map((d) => ({ ...d, where: stepLabel(doc, parseKey(d.step)!) }));
  const yieldOut = steps.filter((s) => isYield(doc, s) && Object.values(s.results).some(failed) && !devs.some((d) => d.step === s.id))
    .map((s) => `The yield of ${stepLabel(doc, s.key)} is out of limits: a deviation note with its reference is needed`);
  const has = (k: BatchEventKind) => batchEvents.some((e) => e.kind === k);
  const status: BatchStatus = has('released') ? 'released' : has('rejected') ? 'rejected' : has('qc_approved') ? 'QC approved'
    : has('production_approved') ? 'production approved' : open.length ? 'in production' : 'manufacturing complete';
  const exc = exceptions(events, batchEvents, read).map((x) => ({ ...x, where: stepLabel(doc, parseKey(x.step)!) }));
  return { status, open, late, deviations: devs, exceptions: exc, yieldOut };
}

/** A batch status in words for people (the key stays as it is in the API and the published views); `capital`: the first letter in capitals. */
export function statusWords(status: string, capital = false): string {
  return capital ? status.charAt(0).toUpperCase() + status.slice(1) : status;
}

/** Why the person may not do the batch action now; null when they may. */
export function batchRefusal(action: BatchAction, v: BatchView, user: { id?: number; permissions: readonly string[] }, note?: number): { status: 403 | 409; error: string; problems: string[] } | null {
  const rule = BATCH_ACTIONS[action];
  if (!user.permissions.includes(rule.permission)) return { status: 403, error: 'forbidden', problems: ['You do not have the permission for this action.'] };
  const no = (...problems: string[]) => (problems.length ? { status: 409 as const, error: 'not_ready', problems } : null);
  const words = statusWords(v.status);
  if (action === 'close-exception' || action === 'send-exception') {
    if (v.status === 'released' || v.status === 'rejected') return no(`The batch is ${words}.`);
    const x = v.exceptions.find((e) => e.note === note);
    if (!x) return no('There is no deviation note without a number with this number.');
    if (x.decision !== 'open') return no(`This note is already ${x.decision === 'closed' ? 'closed here' : 'sent to DIVE'}.`);
    return null;
  }
  if (action === 'close-deviation' || action === 'terminate') {
    if (v.status === 'released' || v.status === 'rejected') return no(`The batch is ${words}.`);
    // Still in production: production has not signed the record. After that, QC and QA decide at release.
    if (action === 'terminate') return ['in production', 'manufacturing complete'].includes(v.status) ? null : no(`Not possible while the batch is ${words}: QA decides at release.`);
    const d = v.deviations.find((x) => x.note === note && x.open);
    if (!d) return no('There is no open deviation note with this number.');
    if (d.status !== undefined) return no(`The status of ${d.reference} comes from DIVE (now ${deviationStatusWords(d.status)}): it is closed there.`);
    // By hand: a second person, who checked the closure in the deviation system or its paper record.
    if (d.by === user.id) return { status: 403, error: 'own_work', problems: ['You typed this deviation number: another QA person closes it.'] };
    return null;
  }
  // TA-20: the record is complete before production signs.
  if (action === 'production-approve' && v.status === 'in production') return no(...v.open);
  if (v.status !== rule.from) return no(`Not possible while the batch is ${words}.`);
  if (action === 'production-approve') return no(...v.late);
  if (action === 'qc-approve') return null;
  // TA-21: release or rejection only with every linked deviation closed; TA-18: a yield out of limits blocks release.
  const open = v.deviations.filter((d) => d.open).map((d) => `Deviation ${d.reference} (${d.where ?? `step ${d.step}`}) is ${d.status ? `still open in DIVE (${deviationStatusWords(d.status)}): it is closed there first` : 'open'}`);
  // Owner decision 20 Nov 2026: every note without a number is decided first; a note sent to Deviations waits until
  // Deviations has filed it (it is then a deviation above, closed there first).
  const undecided = v.exceptions.filter((x) => x.decision !== 'closed').map((x) => x.decision === 'open'
    ? `Deviation note “${x.text}” (${x.where ?? `step ${x.step}`}) waits for a decision: close it here or send it to DIVE`
    : `Deviation note “${x.text}” (${x.where ?? `step ${x.step}`}) was sent to DIVE and is not filed there yet`);
  return no(...open, ...undecided, ...(action === 'release' ? v.yieldOut : []));
}

const SIGNED: readonly State[] = ['done_awaiting_check', 'done', 'checked'];
/** What QA reviews before release (TA-21): every change, departure and finding of the batch. Signatures are the server's. */
export function review(doc: MasterDoc, events: readonly StepEvent[], batchEvents: readonly BatchEvent[], now: Date, read?: ReadonlyMap<string, DeviationStatus> | null) {
  const { steps } = openSteps(doc, events, now);
  const notes = (s: StepView) => s.events.filter((e) => e.kind === 'note');
  return {
    corrections: steps.flatMap((s) => s.replaced.map((r) => ({ step: s.id, ...r }))),
    sentBack: events.filter((e) => e.kind === 'sent_back'),
    late: lateItems(doc, events, now),
    outOfLimits: steps.flatMap((s) => outOfLimits(s).map(([calc, r]) => ({ step: s.id, calc, shown: r.ok ? r.shown : '', notes: notes(s) }))),
    // End-to-end run 29 Nov 2026: a signed step's value that the master gives limits but that was left empty (signed
    // before such a value was required): listed with the values out of limits, never "within its limits".
    notRecorded: steps.filter((s) => SIGNED.includes(s.state)).flatMap((s) => limitedMissing(doc, s).map((label) => ({ step: s.id, label }))),
    inputChanged: steps.filter((s) => s.inputChanged.length).map((s) => ({ step: s.id, changes: s.inputChanged })),
    deviations: deviations(events, batchEvents, read),
    // Owner decision 20 Nov 2026: notes without a number, closed here or sent to Deviations, or waiting for a decision.
    exceptions: exceptions(events, batchEvents, read),
    // Every value typed by hand because a link was absent or down (owner 15 Nov 2026), and who typed it.
    hand: events.flatMap((e) => Object.entries(e.payload.source ?? {}).filter(([, x]) => isHand(x))
      .map(([field, x]) => ({ step: keyId(e), event: e.id, kind: e.kind, field, ...(x as Extract<Source, { from: 'hand' }>), person: e.person, at: e.at }))),
    notApplicable: events.filter((e) => e.kind === 'not_applicable'),
    // Every signature whose training was typed by hand because Recruitment was not reachable (owner, 17 Nov 2026).
    trainingTyped: trainingTyped(events),
    // Demo installations only: every wait ended at once by a person (server/demo.ts).
    demoSkips: events.filter((e) => e.kind === 'demo_wait_skipped'),
    batchEvents,
  };
}
