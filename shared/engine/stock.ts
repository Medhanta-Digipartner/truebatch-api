/**
 * What a step takes from a material lot, as the product publishes it to MMS in material_use_v1 (db/migrations/0011 and
 * 0012, packing/migrations/0104 and 0105: less what a terminated batch gave back), and that quantity in the lot's unit
 * as MMS counts it. MMS shows a lot's available stock as its own balance less what the TrueBatch products used (MMS
 * D-57 to D-59); a lot is not used beyond it while MMS answers.
 */
import { stepLine, stepLineKey, type MasterDoc, type Step } from '../master/schema.js';
import { Dec } from '../templates/index.js';
import type { Stored, Value } from './values.js';
import type { StepView } from './batch.js';
import type { Source } from './links.js';
import { sinceUndo } from './state.js';

// The blocks whose material the other products read as used (material_use_v1 of both products). An isolation load's
// wash too (end-to-end run 30 Nov 2026: db/migrations/0027), and a column portion's eluent (fix 1 Dec 2026: 0033).
export const MATERIAL_USE = ['weigh', 'charge-liquid', 'pack-material-issue', 'container-issue', 'isolate', 'column'];

type Q = { value: string; unit: string };
const isQ = (v: Value | undefined): v is Q => typeof v === 'object' && !Array.isArray(v) && 'value' in v && 'unit' in v;
const material = (st: Step) => { const m = st.settings.material; return typeof m === 'object' && m !== null && 'formula' in m ? m.formula : undefined; };
// Signed done since it was last undone ("Undo: weigh another lot"), as material_use_v1 lists it.
const done = (v: StepView) => sinceUndo(v.events).some((e) => e.kind === 'done');

/**
 * The quantity a step takes from its lot: the net weight of a weighing (when worked out); the quantity of a liquid
 * charged; the wash of an isolation load; the eluent of a column portion (its volume); or the count or quantity issued less what went back to stores unused: of
 * containers, their count back (container-return, of the same material, once signed done), never below 0; of a packing
 * material, what its reconciliation returned to stores uncoded, once that reconciliation is signed done (destroyed and
 * batch-coded material is used, not returned). `steps`: the batch's steps, for the step that counts back.
 */
export function usedQuantity(doc: MasterDoc, st: Step, values: Record<string, Value>, results: Record<string, Stored>, steps: readonly StepView[]): Q | null {
  if (st.block.id === 'weigh') {
    const net = results.net;
    return net?.ok ? { value: net.value, unit: net.unit } : null;
  }
  if (st.block.id === 'charge-liquid') return isQ(values.charged) ? values.charged : null;
  // An isolation load's wash, with its lot (both optional on the step).
  if (st.block.id === 'isolate') return isQ(values.wash) && typeof values.lot === 'string' ? values.wash : null;
  // A column portion: the eluent of its lot that went through, its volume (pooled or rejected).
  if (st.block.id === 'column') return isQ(values.volume) && typeof values.lot === 'string' ? values.volume : null;
  const back = BACK[st.block.id];
  const issued = values.issued;
  if (!back || !isQ(issued)) return null;
  const rec = steps.find((v) => {
    const r = doc.stages[v.key.stage]?.steps[v.key.step];
    return r?.block.id === back && material(r) === material(st) && done(v);
  });
  const returned = rec?.values.returned;
  if (!isQ(returned) || returned.unit !== issued.unit) return issued;
  const left = new Dec(issued.value).minus(returned.value);
  return { value: (st.block.id === 'container-issue' ? Dec.max(0, left) : left).toString(), unit: issued.unit };
}
// The step that counts back what an issue step issued (its field "returned").
const BACK: Record<string, string> = { 'container-issue': 'container-return', 'pack-material-issue': 'printed-reconciliation' };

// The count names material_use_v1 publishes a count in when master data names one (db/migrations/0011).
const COUNT = ['nos', 'no', 'nos.', 'no.', 'units', 'unit', 'pcs', 'pc', 'pieces', 'each', 'ea', 'numbers'];
/**
 * A step's quantity as material_use_v1 publishes it: in the material's unit in master data read when the step was
 * signed done (`stockUnit`): g and mg exactly in kg for a kg material, a count in master data's count name (nos);
 * otherwise in the step's unit.
 */
export function published(q: Q, stockUnit?: string): Q {
  const su = stockUnit?.toLowerCase();
  if (su === 'kg' && ['kg', 'g', 'mg'].includes(q.unit)) return { value: new Dec(q.value).times(q.unit === 'g' ? '0.001' : q.unit === 'mg' ? '0.000001' : '1').toString(), unit: stockUnit! };
  return q.unit === 'units' && su && COUNT.includes(su) ? { value: q.value, unit: stockUnit! } : q;
}
/** The unit a field of `unit` is shown in: master data's name for the material's unit when it is the same unit (nos for units). */
export function unitName(unit: string, stockUnit?: string | null): string {
  const p = published({ value: '1', unit }, stockUnit ?? undefined);
  return p.value === '1' ? p.unit : unit;
}
const stockUnitOf = (v: StepView) => v.events.filter((e) => typeof e.payload.stockUnit === 'string').at(-1)?.payload.stockUnit as string | undefined;

/**
 * What QA said went back to stores unused when terminating the batch (owner, 16 Nov 2026), per lot in the unit
 * material_use_v1 publishes it; the rest of the lot is used (destroyed or in the batch). Payload of the terminate event.
 */
export interface Returned { lot: string; material: string; value: string; unit: string }
export const returnsOf = (batchEvents: readonly { kind: string; payload: { terminated?: boolean; returns?: Returned[] } }[]) =>
  batchEvents.find((e) => e.kind === 'rejected' && e.payload.terminated)?.payload.returns ?? [];
const sameLot = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const order = (a: StepView, b: StepView) => a.key.stage - b.key.stage || a.key.sub - b.key.sub || a.key.step - b.key.step || a.key.round - b.key.round;

/**
 * Every use of a material lot by a batch (signed done, as material_use_v1 lists them) with its quantity as published.
 * `returns` (a terminated batch's) are taken off the uses of the same lot and unit, the last step first, never below 0.
 */
export function materialUses(doc: MasterDoc, steps: readonly StepView[], returns: readonly Returned[] = []): { step: StepView; lot: string; quantity: Q }[] {
  const uses = [...steps].sort(order).flatMap((v) => {
    const st = doc.stages[v.key.stage]?.steps[v.key.step];
    if (!st || !MATERIAL_USE.includes(st.block.id) || !done(v) || typeof v.values.lot !== 'string') return [];
    const quantity = usedQuantity(doc, st, v.values, v.results, steps);
    return quantity ? [{ step: v, lot: v.values.lot, quantity: published(quantity, stockUnitOf(v)) }] : [];
  });
  const left = new Map<Returned, Dec>(returns.map((r) => [r, new Dec(r.value)]));
  return uses.reverse().map((u) => {
    const r = returns.find((x) => sameLot(x.lot, u.lot) && x.unit === u.quantity.unit);
    if (!r) return u;
    const take = Dec.min(left.get(r)!, u.quantity.value);
    left.set(r, left.get(r)!.minus(take));
    return { ...u, quantity: { ...u.quantity, value: new Dec(u.quantity.value).minus(take).toString() } };
  }).reverse();
}

/**
 * Weights taken from MMS dispensing ("Take from MMS": the gross weight names MMS's weighings, server/dispense.ts): MMS
 * took that quantity off the lot when it dispensed it, so it is already out of the lot's stock MMS shows (and MMS counts
 * the step's use once with it, D-75). End-to-end run 30 Nov 2026: the stock check asked the lot for it a second time.
 */
export const takenFromMms = (source: Readonly<Record<string, Source | undefined>>): boolean => {
  const s = source.gross;
  return !!s && s.from === 'mms' && !!s.ref;
};

/** The steps of a batch that have used a material lot, each with its quantity as published (`returns`: as materialUses). */
export const usesOfLot = (doc: MasterDoc, steps: readonly StepView[], lot: string, returns: readonly Returned[] = []) =>
  materialUses(doc, steps, returns).filter((u) => sameLot(u.lot, lot));

/**
 * What the batch has used of each lot, per lot and unit as published, with its material: what QA's terminate asks
 * about.
 */
export function issuedLots(doc: MasterDoc, steps: readonly StepView[]): Returned[] {
  const out: Returned[] = [];
  for (const u of materialUses(doc, steps)) {
    const had = out.find((x) => sameLot(x.lot, u.lot) && x.unit === u.quantity.unit);
    if (had) { had.value = new Dec(had.value).plus(u.quantity.value).toString(); continue; }
    const line = stepLine(doc, doc.stages[u.step.key.stage]!.steps[u.step.key.step]!);
    out.push({ lot: u.lot, material: line ? `${line.code} · ${line.name}` : '', value: u.quantity.value, unit: u.quantity.unit });
  }
  return out;
}

/** Why the quantities QA says went back to stores cannot be taken: one per issued lot, 0 to what the batch used of it. */
export function returnProblems(issued: readonly Returned[], returns: readonly { lot: string; value: string; unit: string }[]): string[] {
  const problems = returns.filter((r) => !issued.some((x) => sameLot(x.lot, r.lot) && x.unit === r.unit))
    .map((r) => `Lot ${r.lot} (${r.unit}) was not issued to this batch.`);
  for (const x of issued) {
    const r = returns.filter((y) => sameLot(y.lot, x.lot) && y.unit === x.unit);
    if (r.length !== 1) problems.push(`Say how much of lot ${x.lot}${x.material ? ` (${x.material})` : ''} went back to stores unused: 0 if none.`);
    else if (new Dec(r[0]!.value).gt(x.value)) problems.push(`Lot ${x.lot}: ${x.value} ${x.unit} was issued to this batch; ${r[0]!.value} ${x.unit} cannot have gone back to stores.`);
  }
  return problems;
}

// As MMS counts a line in the lot's unit (D-59): units of one kind, by a power of ten, so exactly; the count names are
// one unit. Units of different kinds are never converted (MMS lists such a line and does not count it).
const UNIT: Record<string, [kind: string, power: number]> = {
  mg: ['mass', -3], g: ['mass', 0], kg: ['mass', 3],
  ml: ['volume', 0], l: ['volume', 3],
  ...Object.fromEntries(COUNT.map((c) => [c, ['count', 0] as [string, number]])),
};
/**
 * The lot pick list (round 2, 1 Dec 2026): each lot with what is left of it for this product (null: MMS gives no stock,
 * nothing to compare) and the step's need in the lot's unit (null: not known). A lot with nothing left is left out; lots
 * that cannot cover the need come after those that can; otherwise MMS's order (first expiry first) is kept.
 */
export function lotPickOrder<T extends { left: string | null; need: string | null }>(lots: readonly T[]): T[] {
  const kept = lots.filter((x) => x.left === null || new Dec(x.left).gt(0));
  const covers = (x: T) => x.left === null || x.need === null || new Dec(x.left).gte(x.need);
  return [...kept.filter(covers), ...kept.filter((x) => !covers(x))];
}

/**
 * The refusal of a quantity beyond what is available of a lot in MMS (server stockProblem), in the unit of the field
 * typed (screen round 3 Dec 2026, D10: "Lot P26-0001 has 0.25 kg available" for a field in g reads "250 g ... Take at
 * most 250 g"). `had`: what is left, MMS's stock, this product's and the other products' use, in the lot's unit;
 * `typed`: the field as typed; `used`: what it takes from the lot (the issued less any returned). A count, or a field
 * whose unit is not of the lot unit's kind, keeps the lot's unit.
 */
export function lotLeftRefusal(lot: string, had: { left: Dec; stock: Dec; used: Dec; others: Dec; all: Dec | null }, lotUnit: string, typed: Q, used: Q, productName: string): string {
  const inField = inLotUnit({ value: '1', unit: lotUnit }, typed.unit) !== null && !COUNT.includes(lotUnit.trim().toLowerCase());
  const unit = inField ? typed.unit : lotUnit;
  const conv = (d: Dec) => (inField ? inLotUnit({ value: d.toString(), unit: lotUnit }, typed.unit)! : d);
  const available = conv(had.left);
  const want = inLotUnit(used, unit) ?? new Dec(used.value);
  // What may be typed: what is available plus what the field does not take from the lot (counted back as returned).
  const extra = inField && typed.unit === used.unit ? Dec.max(new Dec(typed.value).minus(used.value), 0) : new Dec(0);
  const why = had.left === had.all ? 'after use in all TrueBatch products'
    : `${conv(had.stock)} ${unit} in stock less ${conv(had.used)} ${unit} already used in ${productName}${had.others.gt(0) ? ` and ${conv(had.others)} ${unit} used by the other TrueBatch products` : ''}`;
  return `Lot ${lot} has ${available} ${unit} available in MMS (${why}): `
    + `${want} ${unit} cannot be taken from it. ${available.gt(0) ? `Take at most ${available.plus(extra)} ${unit}, or another lot.` : 'Take another lot.'}`;
}
/** Of a step's values, the packing material's quantity issued as typed (D10), else null. */
export const issuedTyped = (values: Record<string, Value>): Q | null => (isQ(values.issued) ? { value: String(values.issued.value), unit: String(values.issued.unit) } : null);

/** A quantity in the lot's unit, or null when its unit is not of the lot unit's kind. */
export function inLotUnit(q: Q, lotUnit: string): Dec | null {
  const from = UNIT[q.unit.trim().toLowerCase()];
  const to = UNIT[lotUnit.trim().toLowerCase()];
  if (!from || !to || from[0] !== to[0]) return null;
  return new Dec(q.value).times(new Dec(10).pow(from[1] - to[1]));
}

/**
 * TA-27: the retest date, worked out, never typed: the end of the month before the date of manufacture + the master's
 * retest period (as T27's "month before"); TA-25: never later than the date (retest or expiry, whichever first) of a lot
 * used in the batch of the API itself, or of a formula line the master marks as a finished API whose retest date
 * carries (carriesRetest: a blend or a reprocessing into another grade code, screen round S1-2). A synthesis from a key
 * starting material or a crude intermediate is not capped by their dates (ICH Q7). The date of
 * manufacture is the plant-time date the batch's first step started; none before. As output_lot_v1 (db/migrations/0042).
 * `lot`: the lot whose date it is, when that comes before the retest period's end.
 */
export function retestOf(doc: MasterDoc, steps: readonly StepView[], manufactured: string | undefined): { on: string; lot?: { lot: string; code: string } } | undefined {
  if (!manufactured) return undefined;
  const [y, m] = manufactured.split('-').map(Number) as [number, number];
  const end = new Date(Date.UTC(y, m - 1 + doc.header.retestMonths, 0)).toISOString().slice(0, 10);
  const lots = steps.flatMap((v) => {
    const st = doc.stages[v.key.stage]?.steps[v.key.step];
    const line = st && lineOf(doc, st);
    const until = v.values['lot.expiry'];
    const counts = line && (line.materialItemId === doc.header.productItemId || line.carriesRetest === true);
    return counts && typeof until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(until) ? [{ until, lot: String(v.values.lot ?? '').trim(), code: line.code }] : [];
  }).sort((a, b) => a.until.localeCompare(b.until));
  const first = lots[0];
  return first && first.until < end ? { on: first.until, lot: { lot: first.lot, code: first.code } } : { on: end };
}
export const retestDate = (doc: MasterDoc, steps: readonly StepView[], manufactured: string | undefined): string | undefined => retestOf(doc, steps, manufactured)?.on;
/** TA-25 on the record: why the retest date is earlier than the retest period gives. */
export const retestWhy = (r: ReturnType<typeof retestOf>): string | undefined =>
  r?.lot ? `not later than the retest or expiry date (whichever first) of lot ${r.lot.lot || '—'} of ${r.lot.code} used in the batch` : undefined;
const lineOf = (doc: MasterDoc, st: Step) => stepLine(doc, st);

/**
 * Loop round 3b (1 Dec 2026, TA260013: weighed lot O26-0018, "Lot charged: O26-0008" accepted): a charge step (gmp
 * 'charge-in') charges what was dispensed for its formula line in this batch, so its lot is one of the lots the line's
 * weighing steps took (pulled from them, never picked from MMS's list); another lot is refused, and so is a charge
 * before any of the line's weighings has a lot. A line the master weighs nowhere (a liquid charged straight from its
 * lot): null, not compared. `lots`: the lots it may take.
 */
export function chargeLots(doc: MasterDoc, steps: readonly StepView[], key: { stage: number; step: number }, isWeighing: (block: { id: string; version: number }) => boolean): { line: string; lots: string[] } | null {
  const st = doc.stages[key.stage]?.steps[key.step];
  const line = st ? stepLineKey(st) : undefined;
  if (!line) return null;
  if (!doc.stages.some((s) => s.steps.some((x) => isWeighing(x.block) && stepLineKey(x) === line))) return null;
  const lots = steps.filter((v) => { const x = doc.stages[v.key.stage]?.steps[v.key.step]; return !!x && isWeighing(x.block) && stepLineKey(x) === line && typeof v.values.lot === 'string'; })
    .map((v) => String(v.values.lot).trim());
  const m = st ? stepLine(doc, st) : undefined;
  return { line: m ? `${m.code} ${m.name}` : line, lots: [...new Set(lots)] };
}
export function chargeLotRefusal(c: { line: string; lots: string[] } | null, lot: string): string | null {
  if (!c) return null;
  if (!c.lots.length) return `No lot of ${c.line} has been weighed in this batch yet: weigh it first, then charge the lot weighed.`;
  if (c.lots.some((x) => x.toLowerCase() === lot.trim().toLowerCase())) return null;
  return `Lot ${lot} was not dispensed for ${c.line} in this batch: the weighing took lot ${c.lots.join(', ')}. Charge the lot weighed.`;
}
