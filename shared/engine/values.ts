/**
 * Recorded values and the results of the block's calculations. Every GMP number comes from the templates library:
 * this file only picks the inputs (fields, settings, earlier steps, formula lines) and calls the templates.
 */
import { Dec, decimalsOf, findUnit, roundedText, type Outcome, type Q, type ResultValue } from '../templates/index.js';
import { findBlock, type Block, type BlockField } from '../blocks/index.js';
import type { FormulaLine, Limit, MasterDoc, SettingValue, Step } from '../master/schema.js';
import { callTemplate } from './templates.js';
import { keyId, type StepEvent, type StepKey } from './state.js';
import type { Source } from './links.js';

/** A recorded value: a number with its unit, a list of them, a text (yes/no, choice, lot, time) or a picked item (with its type, room and the room's area). */
export type Value = { value: string; unit: string } | { value: string; unit: string }[] | string
  | { itemId: string; code: string; name: string; version: number; type?: string | null; room?: string | null; area?: string | null };

/** A template's outcome as stored in the event payload: decimals as full-precision text, with the worked line. */
export type Stored = ({ ok: true; value: string; unit: string; shown: string; check?: { pass: boolean; level: string; shown: string } } & Record<string, unknown>) | { ok: false; message: string };
export const store = (o: Outcome<object>): Stored => JSON.parse(JSON.stringify(o)) as Stored;
// A result passed on as an input: its full value, written with at least 3 decimals for the worked line (only zeros
// are added, nothing is rounded); a whole count (tablets, packs) stays whole: "4920 packs", not "4920.000 packs".
const exact = (v: Dec | string, unit: string): Q => {
  const d = new Dec(v);
  return { value: d.toFixed(findUnit(unit)?.kind === 'count' && d.isInteger() ? 0 : Math.max(d.decimalPlaces(), 3)), unit };
};
const asQ = (r: Stored): Q | undefined => (r.ok ? exact(r.value, r.unit) : undefined);
/**
 * Loop round 2 (1 Dec 2026): the figure a result's worked line ends with, when it is the value exactly ("12.500 kg −
 * 0.500 kg = 12.000 kg" gives "12.000"), so a check of it in the same step shows the same figure.
 */
const writtenEnd = (r: Stored): { written?: string } => {
  const m = r.ok ? /=\s*(-?\d+(?:\.\d+)?)(?:\s+(\S+))?\s*$/.exec(r.shown) : null;
  return m && r.ok && (m[2] ?? '') === r.unit && new Dec(m[1]!).eq(new Dec(r.value)) ? { written: m[1]! } : {};
};

/** The checks inside a result that failed (check, rsdCheck, unaccountedCheck ...). */
export function failed(r: Stored | undefined): boolean {
  if (!r?.ok) return false;
  return Object.entries(r).some(([k, v]) => /check$/i.test(k) && (v as { pass?: boolean } | null)?.pass === false);
}

export interface Current {
  values: Record<string, Value>;
  results: Record<string, Stored>;
  // Corrections replace a value; the original stays in the record.
  // Fix 30 Nov 2026: `outOfLimits`, a reading changed before signing while the step was out of limits (the results out
  // of limits then, in words): a corrected out-of-limit reading, with its reason.
  replaced: { field: string; was: Value; now: Value; reason: string; person: number | null; at: Date; outOfLimits?: string[] }[];
  // The events of other steps (or rounds) the current results were worked out from.
  uses: number[];
  // Where each current value came from, when a link gives it (links.ts).
  source: Record<string, Source>;
}

/** The same value, whatever the order of its keys (a value read back from jsonb has its keys reordered). */
export function sameValue(a: unknown, b: unknown): boolean {
  const canon = (x: unknown): unknown => Array.isArray(x) ? x.map(canon)
    : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0)).map(([k, y]) => [k, canon(y)])) : x;
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/**
 * The current values of one step instance: later values and corrections replace earlier ones, which are kept. A
 * "done" that carries results (signing again after an input changed) replaces the results.
 */
export function currentValues(events: readonly StepEvent[]): Current {
  const c: Current = { values: {}, results: {}, replaced: [], uses: [], source: {} };
  for (const e of events) {
    // Undone ("Undo: weigh another lot"): every value is replaced by nothing (kept in the record as undone, with the
    // reason); recorded again after.
    if (e.kind === 'undone') {
      for (const [k, v] of Object.entries(c.values)) c.replaced.push({ field: k, was: v, now: 'undone', reason: e.payload.reason ?? '', person: e.person, at: e.at });
      Object.assign(c, { values: {}, results: {}, uses: [], source: {} });
      continue;
    }
    if (e.kind !== 'value' && e.kind !== 'corrected' && !e.payload.results) continue;
    for (const [k, v] of Object.entries(e.payload.values ?? {})) {
      const was = c.values[k];
      if (e.kind === 'corrected' && was !== undefined) c.replaced.push({ field: k, was, now: v, reason: e.payload.reason ?? '', person: e.person, at: e.at });
      // Fix 30 Nov 2026: a value recorded over another while the step was out of limits keeps the first one, as a correction.
      else if (e.kind === 'value' && was !== undefined && e.payload.outOfLimits?.length && !sameValue(was, v)) {
        c.replaced.push({ field: k, was, now: v, reason: e.payload.reason ?? '', person: e.person, at: e.at, outOfLimits: e.payload.outOfLimits });
      }
      c.values[k] = v;
      // A value typed again replaces where it came from too.
      if (e.payload.source?.[k]) c.source[k] = e.payload.source[k]; else delete c.source[k];
    }
    // Loop round 2 (1 Dec 2026): a certificate value of the previous lot goes with the lot change (a correction keeps it as replaced).
    for (const k of e.payload.cleared ?? []) {
      const was = c.values[k];
      if (was === undefined) continue;
      if (e.kind === 'corrected') c.replaced.push({ field: k, was, now: 'none for this lot', reason: e.payload.reason ?? '', person: e.person, at: e.at });
      delete c.values[k];
      delete c.source[k];
    }
    if (e.payload.results) { c.results = e.payload.results; c.uses = e.payload.uses ?? []; }
  }
  return c;
}

/**
 * GMP: a result must not silently keep a value that was changed after it was used. Returns the events that changed
 * one of the used steps since (a correction, or results worked out again); empty when the inputs are as used.
 */
export function inputChanges<E extends StepEvent>(events: readonly E[], uses: readonly number[]): E[] {
  return [...new Set(uses)].flatMap((u) => {
    const src = events.find((e) => e.id === u);
    return src ? events.filter((e) => e.id > u && e.payload.results && keyId(e) === keyId(src)) : [];
  });
}

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
/** Reads a typed value for a field (machine, room and timer values are the server's). */
export function readValue(f: BlockField, raw: unknown, unit: string): Value | { error: string } {
  const bad = (why: string) => ({ error: `${f.label}: ${why}` });
  if (f.kind === 'number') {
    const one = (x: unknown) => (typeof x === 'string' && NUMBER.test(x.trim()) ? { value: x.trim(), unit } : null);
    if (f.count === undefined) return one(raw) ?? bad('type a number, e.g. "50.300"');
    if (!Array.isArray(raw) || raw.length !== f.count) return bad(`give exactly ${f.count} readings`);
    const list = raw.map(one);
    return list.every((x) => x !== null) ? (list as { value: string; unit: string }[]) : bad('every reading must be a number');
  }
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2000) return bad('missing');
  const t = raw.trim();
  if (f.kind === 'yes-no' && t !== 'yes' && t !== 'no') return bad('answer yes or no');
  if (f.kind === 'choice' && !f.options?.includes(t)) return bad(`choose one of ${f.options?.join(', ')}`);
  if (f.kind === 'lot' && t.length > 60) return bad('a lot number has at most 60 characters');
  return t;
}

const MISSING = Symbol('missing');
// An optional "$name?" that is not set, or an object of a list holding one ({ name: 'binder 2', quantity: '$binder2?' }).
const unset = (x: unknown, inputs: Record<string, unknown>): boolean => (typeof x === 'string' ? x.startsWith('$') && x.endsWith('?') && inputs[x.slice(1, -1)] === undefined
  : !!x && typeof x === 'object' && !Array.isArray(x) && Object.values(x).some((v) => typeof v === 'string' && unset(v, inputs)));
/**
 * Replaces each "$name" by its input; MISSING when one is not there yet (the calculation then waits). "$name?" is an
 * optional setting or field: left out when not set. "$prev.name" is the same field or calculation in the previous round.
 */
function resolve(x: unknown, inputs: Record<string, unknown>): unknown {
  if (typeof x === 'string' && x.endsWith('?') && x.startsWith('$')) return inputs[x.slice(1, -1)];
  if (typeof x === 'string' && x.startsWith('$')) return x.slice(1) in inputs ? inputs[x.slice(1)] : MISSING;
  if (Array.isArray(x)) {
    const a = x.map((y) => resolve(y, inputs));
    // An optional entry that is not set is left out of the list (e.g. the second stage of a staged test, a second binder).
    return a.includes(MISSING) ? MISSING : a.filter((_, i) => !unset(x[i], inputs));
  }
  if (x && typeof x === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) { const r = resolve(v, inputs); if (r === MISSING) return MISSING; o[k] = r; }
    return o;
  }
  return x;
}

/**
 * The latest round of a step that has values, in the copy `sub` (or the given round). The id of its latest event
 * with values or results goes into `uses`.
 */
function latestValues(events: readonly StepEvent[], stage: number, sub: number, step: number, uses: number[], round?: number): Current {
  const mine = events.filter((e) => e.stage === stage && e.sub === sub && e.step === step);
  const last = round ?? Math.max(0, ...mine.filter((e) => e.kind === 'value' || e.kind === 'corrected').map((e) => e.round));
  const these = mine.filter((e) => e.round === last);
  const used = these.filter((e) => e.payload.values || e.payload.results).at(-1);
  if (used) uses.push(used.id);
  return currentValues(these);
}

/** An earlier step's field or calculation, "stage/step/name". In the same sub-batch stage: the same copy. */
function refValue(doc: MasterDoc, events: readonly StepEvent[], here: StepKey, ref: string, uses: number[]): unknown {
  const [sk, tk, name] = ref.split('/') as [string, string, string];
  const si = doc.stages.findIndex((s) => s.key === sk);
  const ti = doc.stages[si]?.steps.findIndex((t) => t.key === tk) ?? -1;
  if (ti < 0) return undefined;
  const c = latestValues(events, si, si === here.stage ? here.sub : 1, ti, uses);
  return name in c.values ? c.values[name] : c.results[name] ? asQ(c.results[name]) : undefined;
}

/** A header value: the API expected per batch. */
export const headerValue = (doc: MasterDoc, _h: 'batchSize'): string => `${doc.header.batchSize} kg`;

const qText = (q: Q) => (typeof q === 'string' ? q : `${q.value} ${q.unit}`);
/** Several quantities in kg as one: the T2 total, its figure as written ("10.000 kg + 10.000 kg = 20.000 kg"); one is itself. */
function totalKg(qs: Q[]): { q: Q; text: string } | undefined {
  if (qs.length === 1) return { q: qs[0]!, text: qText(qs[0]!) };
  const r = callTemplate('T2', { values: qs, unit: 'kg' });
  if (!r.ok) return undefined;
  const end = r.shown.split(' = ').at(-1)!.split(/\s+/)[0]!;
  return { q: { value: end.includes('…') ? r.value.toString() : end, unit: 'kg' }, text: r.shown };
}

/**
 * The key input of a stage (T28, plan 3c.2): its starting material line (a quantity in kg), or else the intermediate of
 * the earlier stage it uses (its expected kg). Equivalents and quantities per kg are worked out on it.
 * Loop round 8 (R8-1, 2 Dec 2026): a blend of several lots of one material has a starting material line per lot (one
 * weighing step takes one lot); the lines of that material together are the key input, on their total.
 */
export interface KeyInput { name: string; planned: string; mw?: string; lines?: FormulaLine[]; from?: number }
export function keyInput(doc: MasterDoc, stageKey: string): KeyInput | undefined {
  const all = doc.formula.filter((l) => l.stage === stageKey && l.role === 'starting material');
  const sm = all.filter((l) => l.materialItemId === all[0]?.materialItemId);
  if (sm.length) {
    if (!sm.every((l) => l.quantity && l.unit === 'kg')) return undefined;
    const planned = totalKg(sm.map((l) => `${l.quantity} kg`));
    return planned && { name: sm[0]!.name, planned: qText(planned.q), mw: sm[0]!.mw, lines: sm };
  }
  for (const u of doc.stages.find((s) => s.key === stageKey)?.uses ?? []) {
    const from = doc.stages.findIndex((s) => s.key === u && s.kind === 'normal' && s.produces);
    const p = doc.stages[from]?.produces;
    if (p) return p.expectedKg ? { name: p.name, planned: `${p.expectedKg} kg`, mw: p.mw, from } : undefined;
  }
  return undefined;
}

/**
 * The key input as charged in this batch: the net weight of the step that weighed the starting material, or the output
 * of the stage yield of the intermediate's stage; until then, as planned.
 */
/** A weighed result as its line ends ("… = 12.000 kg" gives 12.000 kg), else its value: the figure keeps the balance's decimals. */
const asWritten = (r: Stored & { ok: true }): Q => ({ value: writtenEnd(r).written ?? r.value, unit: r.unit });
function actualKey(doc: MasterDoc, events: readonly StepEvent[], here: StepKey, k: KeyInput, uses: number[]): { q: Q; actual: boolean; text: string } {
  // The net of each starting material line, from the first step that weighed it; actual once every line is weighed.
  const nets = new Map<string, { q: Q; text: string }>();
  for (const [si, s] of doc.stages.entries()) for (const [ti, t] of s.steps.entries()) {
    const c = () => latestValues(events, si, si === here.stage ? here.sub : 1, ti, uses);
    const line = k.lines?.find((l) => !nets.has(l.key) && Object.values(t.settings).some((v) => typeof v === 'object' && 'formula' in v && v.formula === l.key));
    if (line) {
      const net = c().results.net;
      // Loop round 3 (1 Dec 2026, "12 kg ÷ 260.3 g/mol" for a net of 12.000 kg): the key input as its net line wrote it.
      if (net?.ok) nets.set(line.key, { q: asWritten(net), text: net.shown.split(' = ').at(-1)! });
      if (nets.size === k.lines!.length) {
        const all = k.lines!.map((l) => nets.get(l.key)!);
        const sum = totalKg(all.map((n) => n.q));
        if (sum) return { q: sum.q, actual: true, text: all.length === 1 ? all[0]!.text : sum.text };
      }
    }
    if (k.from === si && t.block.id === 'stage-yield') {
      const out = c().values.output;
      if (out && typeof out === 'object' && 'value' in out) return { q: out as Q, actual: true, text: qText(out as Q) };
    }
  }
  return { q: k.planned, actual: false, text: k.planned };
}
/**
 * Dispensing in MMS: whether a line charged per kg or by equivalents of its stage's key input has the key input as
 * charged in this batch (the starting material's net weight, or the yield of the intermediate's stage), not only as
 * planned; null for a line per batch. The key input's name comes with it.
 */
export function keyInputCharged(doc: MasterDoc, events: readonly StepEvent[], here: StepKey, line: FormulaLine): { charged: boolean; name: string } | null {
  if (line.eq === undefined && line.unit !== 'L/kg' && line.unit !== 'kg/kg') return null;
  const k = keyInput(doc, line.stage);
  return { charged: !!k && actualKey(doc, events, here, k, []).actual, name: k?.name ?? 'the key input' };
}
/** A formula line's quantity as the master writes it: "1.20 eq", "250.0 kg", "5.0 L/kg of the key input". */
export const formulaText = (l: FormulaLine): string => (l.eq !== undefined ? `${l.eq} eq${l.unit === 'L' ? ' (as a volume)' : ''}`
  : l.quantity && l.unit ? `${l.quantity} ${l.unit}${l.unit.includes('/') ? ' of the key input' : ''}` : '(not set)');

/**
 * A formula line's batch quantity: as written per batch (kg, L), per kg of the stage's key input (T8), or by molar
 * equivalents of it (T28); on the actual key input once it is recorded. Then, when adjusted, the line's adjustments in
 * order: T11 salt factor, T9 potency (with the lot's assay, water, LOD from this step) or T18 content, T16 overage.
 */
export function lineQuantity(doc: MasterDoc, events: readonly StepEvent[], here: StepKey, line: FormulaLine, adjusted: boolean, values: Record<string, Value>, uses: number[] = []): Stored {
  let q: Outcome<object>;
  const shown: string[] = [];
  const perKey = line.eq !== undefined || line.unit === 'L/kg' || line.unit === 'kg/kg';
  if (!perKey) {
    if (!line.quantity || !line.unit) return { ok: false, message: `${line.name} has no quantity in the formula` };
    // Per unit × 1 keeps the line's own unit, a count too (the product of a count and a plain number is a plain number:
    // "2 units per batch" came out as 2 with no unit, end-to-end run 30 Nov 2026).
    q = callTemplate('T8', { mode: 'per unit', perUnit: `${line.quantity} ${line.unit}`, count: '1' });
    if (q.ok) q = { ...q, shown: `${line.quantity} ${line.unit} per batch = ${q.shown.split(' = ').at(-1)}` };
  } else {
    const k = keyInput(doc, line.stage);
    if (!k) return { ok: false, message: `${line.name} is charged per kg or by equivalents of the key input, but its stage has no key input (a starting material in kg, or the intermediate of a stage it uses with its expected kg)` };
    const key = actualKey(doc, events, here, k, uses);
    const on = `${key.actual ? 'on the actual' : 'on the planned'} ${k.name} ${key.text}`;
    if (line.eq !== undefined) {
      q = callTemplate('T28', { mode: 'equivalents', key: key.q, keyMw: k.mw ?? '', eq: line.eq, mw: line.mw ?? '',
        ...(line.unit === 'L' ? { density: `${line.density ?? ''} kg/L`, unit: 'L' } : { unit: 'kg' }) });
    } else {
      const kg = typeof key.q === 'string' ? key.q.split(/\s+/)[0]! : key.q.value;
      q = callTemplate('T8', { mode: 'product', factors: [`${line.quantity ?? ''} ${line.unit === 'L/kg' ? 'L' : 'kg'}`, kg] });
      if (q.ok) q = { ...q, shown: `${line.quantity} ${line.unit} × ${q.shown.split(' × ')[1]}` };
    }
    if (q.ok) q = { ...q, shown: `${q.shown} (${on})` };
  }
  const next = (o: Outcome<object>) => { if (q.ok) shown.push(q.shown); q = o; };
  const a = adjusted ? line.adjust : undefined;
  const certificate = (k: string) => values[k] as Q | undefined;
  const unit = (x: Outcome<object>) => (x.ok ? (x as { unit: string }).unit : 'kg');
  if (a?.salt && q.ok) next(callTemplate('T11', { quantity: exact(q.value, q.unit), from: a.salt.from, to: a.salt.to, unit: unit(q) }));
  if (a?.potency && q.ok) {
    next(callTemplate('T9', { ...a.potency, standard: a.salt ? q : exact(q.value, q.unit),
      assay: certificate('assay'), water: certificate('water'), lod: certificate('lod'), unit: unit(q) }));
  } else if (a?.content && q.ok) {
    next(callTemplate('T18', { ...a.content, target: exact(q.value, q.unit), content: certificate('content'), unit: unit(q) }));
  }
  if (a?.overage && q.ok) next(callTemplate('T16', { quantity: exact(q.value, q.unit), overagePercent: a.overage.percent, maxOveragePercent: a.overage.maxPercent, unit: unit(q) }));
  const r = store(q);
  return r.ok && shown.length ? { ...r, shown: [...shown, r.shown].join('; then ') } : r;
}

/** The molar theoretical yield of a stage (T28): its key input (actual once recorded) × product per mol × the product's MW. */
export function molarTheoretical(doc: MasterDoc, events: readonly StepEvent[], here: StepKey, uses: number[] = []): Stored {
  const s = doc.stages[here.stage]!;
  const k = keyInput(doc, s.key);
  const mw = s.produces?.mw ?? (here.stage === doc.stages.length - 1 || !s.produces ? doc.header.mw : undefined);
  if (!k) return { ok: false, message: `Stage ${s.name} has no key input for a molar theoretical yield` };
  if (!mw) return { ok: false, message: `The molecular weight of what ${s.name} makes is not set` };
  const key = actualKey(doc, events, here, k, uses);
  return store(callTemplate('T28', { mode: 'theoretical yield', key: key.q, keyMw: k.mw ?? '', mw, ...(s.produces?.perMol ? { perMol: s.produces.perMol } : {}), unit: 'kg' }));
}

/**
 * The results of a step's calculations for its current values: settings that refer to the formula or the header are
 * worked out first (they show their own worked line), then the block's calculations in order. A calculation whose
 * inputs are not all there yet is left out until they are. The ids of the other steps' events used go into `uses`.
 */
export function evaluate(doc: MasterDoc, events: readonly StepEvent[], key: StepKey, values: Record<string, Value>, uses: number[] = []): Record<string, Stored> {
  const step = doc.stages[key.stage]?.steps[key.step];
  const block = step && findBlock(step.block);
  if (!step || !block) return {};
  const results: Record<string, Stored> = {};
  const inputs: Record<string, unknown> = { ...values };
  // Loop round 2 (1 Dec 2026): a number recorded in this step is a reading (a balance print, a gauge): its worked lines
  // show it as recorded (templates/core.ts shownNumber), however many decimals the instrument gives.
  for (const f of block.fields) {
    const x = values[f.name];
    if (f.kind === 'number' && x && typeof x === 'object' && !Array.isArray(x) && 'value' in x && 'unit' in x) inputs[f.name] = { ...x, reading: true };
  }
  // C1 takes earlier results as results, and shows them at display precision.
  const asResults: Record<string, ResultValue> = {};
  if (key.round > 1 && JSON.stringify(block.calcs).includes('"$prev.')) {
    const p = latestValues(events, key.stage, key.sub, key.step, uses, key.round - 1);
    for (const [k, v] of Object.entries(p.values)) inputs[`prev.${k}`] = v;
    for (const [k, r] of Object.entries(p.results)) if (r.ok) inputs[`prev.${k}`] = asQ(r);
  }
  // A field's values in the earlier rounds of this step.
  const calcs = JSON.stringify(block.calcs);
  for (const name of new Set([...calcs.matchAll(/"\$earlier\.([a-zA-Z0-9]+)/g)].map((m) => m[1]!))) {
    const seen: string[] = [];
    for (let r = 1; r < key.round; r++) { const v = latestValues(events, key.stage, key.sub, key.step, uses, r).values[name]; if (typeof v === 'string') seen.push(v); }
    inputs[`earlier.${name}`] = seen.join('\n');
  }
  for (const s of block.settings) {
    const v: SettingValue | undefined = step.settings[s.name];
    if (v === undefined) continue;
    if (typeof v === 'string' || 'unit' in v) { inputs[s.name] = v; continue; }
    if ('ref' in v) { const r = refValue(doc, events, key, v.ref, uses); if (r !== undefined) inputs[s.name] = r; continue; }
    if ('formula' in v) {
      const line = doc.formula.find((l) => l.key === v.formula);
      if (s.kind === 'material' || !line) continue;
      results[s.name] = lineQuantity(doc, events, key, line, v.adjusted ?? false, values, uses);
    } else if ('molar' in v) {
      results[s.name] = molarTheoretical(doc, events, key, uses);
    } else {
      inputs[s.name] = headerValue(doc, v.header);
      continue;
    }
    const r = results[s.name]!;
    if (r.ok) { inputs[s.name] = asQ(r); asResults[s.name] = { ok: true, value: new Dec(r.value), unit: r.unit }; }
  }
  for (const c of block.calcs) {
    // A limit check of an optional value that was not given, or against an optional limit the master did not set,
    // checks nothing: it is left out, as "$name?" promises.
    const c1 = c.args as { value?: unknown; limit?: unknown };
    if (c.template === 'C1' && (unset(c1.value, { ...inputs, ...asResults }) || unset(c1.limit, { ...inputs, ...asResults }))) continue;
    const args = resolve(c.args, c.template === 'C1' ? { ...inputs, ...asResults } : inputs);
    if (args === MISSING) continue;
    const skip = c.template === 'T13' && events.some((e) => e.kind === 'demo_wait_skipped' && e.payload.timer === durationId(key, c.name));
    const r = store(callTemplate(c.template, skip ? lowMet(args as { limit?: Limit }) : args));
    if (skip && r.ok) {
      r.shown += DEMO_SKIPPED;
      if (r.check) r.check.shown += DEMO_SKIPPED;
    }
    results[c.name] = r;
    const q = asQ(r);
    if (q) inputs[c.name] = q;
    if (r.ok) asResults[c.name] = { ok: true, value: new Dec(r.value), unit: r.unit, ...writtenEnd(r) };
  }
  // Fix 30 Nov 2026: a target a weighing is checked around (C1 with a number of centreDecimals: the weigh block, which
  // MMS dispenses) carries the figure it is shown as (toWeigh), as the check shows it. Loop round 3: the check and MMS
  // read the full value (dispense.ts fullTarget); toWeigh is display only. 'unit' (a liquid charged at the vessel) too.
  for (const c of block.calcs) {
    const around = c.template === 'C1' ? (c.args as { around?: { centre?: unknown; centreDecimals?: number | 'unit' } }).around : undefined;
    const name = typeof around?.centre === 'string' && around.centre.startsWith('$') ? around.centre.slice(1) : undefined;
    const r = name ? results[name] : undefined;
    // Loop round 3: once weighed, to the decimals the weight was written with when finer (series.ts C1 does the same).
    const valueOf = (c.args as { value?: unknown }).value;
    const weighed = typeof valueOf === 'string' && valueOf.startsWith('$') ? results[valueOf.slice(1)] : undefined;
    const w = weighed?.ok ? writtenEnd(weighed).written : undefined;
    const dp = typeof around?.centreDecimals === 'number' ? Math.max(around.centreDecimals, w ? Math.min(decimalsOf(w), 6) : 0) : 0;
    if (typeof around?.centreDecimals === 'number' && r?.ok) {
      // Round 4 (Injectables TI260031 D14: "Target quantity: 0.10111 kg" over "… = 0.1011 kg"): the worked line ends with
      // the target's figure, to its digits.
      const toWeigh = roundedText(new Dec(r.value), '', dp);
      const shown = r.shown.replace(/= (-?\d[\d,]*(?:\.\d+)?) (\S+)$/, (m, _n: string, u: string) => (u === r.unit ? `= ${toWeigh} ${u}` : m));
      results[name!] = { ...r, shown, toWeigh };
    }
  }
  return results;
}

/** Demo only: the timer id of a block's minimum duration (a mixing time) in one step instance (batch.ts timers). */
export const durationId = (k: StepKey, calc: string) => `dur:${keyId(k)}:${calc}`;
const DEMO_SKIPPED = ' · DEMO: wait skipped';
// The limit without its lower bound: the wait was skipped, the upper limit still applies.
const lowMet = (a: { limit?: Limit }) => {
  const { low: _low, lowStrict: _strict, alertLow: _alert, ...rest } = a.limit ?? { unit: '' };
  return { ...a, limit: rest.high === undefined ? undefined : rest };
};

/**
 * The minimum durations of a step: the block's T13 durations from a start timer field to an end timer field (the
 * mixing times) whose limit, as the master sets it, has a lower bound.
 */
export function durations(block: Block | undefined, st: Step): { calc: string; label: string; start: string; end: string; limit: Limit & { low: string } }[] {
  const timer = (x: unknown) => block?.fields.find((f) => f.kind === 'timer' && x === `$${f.name}`)?.name;
  return (block?.calcs ?? []).flatMap((c) => {
    const a = c.args;
    const limit = typeof a.limit === 'string' ? st.settings[a.limit.slice(1).replace(/\?$/, '')] : undefined;
    const [start, end] = [timer(a.start), timer(a.end)];
    return c.template === 'T13' && a.mode === 'duration' && start && end && typeof limit === 'object' && 'low' in limit && limit.low
      ? [{ calc: c.name, label: c.label, start, end, limit: { ...limit, low: limit.low } }] : [];
  });
}
