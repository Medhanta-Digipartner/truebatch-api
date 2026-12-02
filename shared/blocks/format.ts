/**
 * The block description format. A block is DATA: the fields a person records, the settings a master step fills, the
 * templates it applies to them, its default instruction and signatures. One engine runs every block the same way; a
 * new block is a new description file (listed in index.ts).
 *
 * Calculation arguments are the template's own input object, written as JSON. A string "$name" is replaced by the
 * value of this step's field, setting or earlier calculation of that name; everything else is passed as written.
 * "$name?" names an optional setting or field (left out when it is not set, and left out of a list). "$prev.name" is the
 * same field or calculation in the previous round of a repeat-until step (in round 1 the calculation waits).
 */
import { z } from 'zod';
import { findUnit } from '../templates/index.js';
import { TEMPLATES } from '../engine/templates.js';

const name = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/);

export const FIELD_KINDS = ['number', 'text', 'yes-no', 'choice', 'timer', 'lot', 'machine', 'room'] as const;
export const fieldSchema = z.object({
  name,
  label: z.string().min(1),
  kind: z.enum(FIELD_KINDS),
  // number: the unit from the unit list, or "$setting" when the master step names it.
  unit: z.string().optional(),
  // number: a list of exactly this many readings (e.g. 20 tablet weights).
  count: z.number().int().min(2).max(100).optional(),
  // choice: the fixed list.
  options: z.array(z.string().min(1)).optional(),
  optional: z.boolean().optional(),
  // text: a calendar date, picked from a date picker and kept as YYYY-MM-DD; shown as "31 Oct 2029".
  date: z.boolean().optional(),
  // machine: words of master data's type it takes (any of them, without case), e.g. ["balance"]; none: any type. A type
  // with one of the notTypes words is not taken (a QC lab "Analytical balance" is not a dispensing balance).
  types: z.array(z.string().regex(/^[a-z][a-z ]*$/)).optional(),
  notTypes: z.array(z.string().regex(/^[a-z][a-z ]*$/)).optional(),
  // number: an in-process test done in the QC lab on a sample of THIS step (Tablets round 42; owner: in-process lab tests
  // are picked from LIMS, not typed). The step publishes a lab request when it starts (report.lab_request_v1); while the
  // LIMS link answers the field picks the reported figure of a result of an approved in-process report of that request;
  // absent or down, typed by hand (shared/engine/lims.ts). API's are single results (no lists of readings).
  qc: z.literal('in_process').optional(),
}).strict();

export const SETTING_KINDS = ['quantity', 'limit', 'number', 'text', 'material'] as const;
export const settingSchema = z.object({
  name,
  label: z.string().min(1),
  kind: z.enum(SETTING_KINDS),
  // text: the fixed list the master picks from.
  options: z.array(z.string().min(1)).optional(),
  optional: z.boolean().optional(),
  // quantity: 'tolerance', a small difference (the largest change between rounds of drying to constant weight): typed
  // only, so never a formula line (its batch quantity), the batch size or an earlier step (checks.ts; Tablets round 31).
  // 'container': a quantity per container (the nominal fill of a drum), not per batch. Neither scales when a master is
  // copied to a new batch size (screen round S1-1).
  notBatch: z.enum(['tolerance', 'container']).optional(),
}).strict();

export const calcSchema = z.object({
  name,
  label: z.string().min(1),
  template: z.string(),
  args: z.record(z.string(), z.unknown()),
}).strict();

export const blockSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  version: z.number().int().min(1),
  name: z.string().min(1),
  instruction: z.string().min(1),
  // TA-08: weighing, charge-in, yield and line clearance always need a second-person check.
  gmp: z.enum(['weighing', 'charge-in', 'yield', 'line-clearance']).optional(),
  // Default signatures: the performer always signs; a second person checks when true.
  checker: z.boolean(),
  fields: z.array(fieldSchema).min(1),
  settings: z.array(settingSchema),
  calcs: z.array(calcSchema),
  // For repeat-until: the calculation whose check stops the rounds (the master step may name another).
  stop: name.optional(),
  // Rounds every N minutes (periodic in-process checks); the master may not set more than maxMinutes (TA-15).
  // alongside: the steps after it open once its first round is done, and its rounds go on beside them; the stage
  // closes only when its stop check passes.
  periodic: z.object({ maxMinutes: z.number().int().positive(), alongside: z.boolean().optional() }).strict().optional(),
  // A new master step from this block starts as a QA hold (the master may change it).
  qaHold: z.boolean().optional(),
  // The name of a step that names a material, "{material}" its name and code: "Issue {material}".
  title: z.string().regex(/\{material\}/).optional(),
}).strict();

export type BlockField = z.infer<typeof fieldSchema>;
export type BlockSetting = z.infer<typeof settingSchema>;
export type Block = z.infer<typeof blockSchema>;

// "$earlier.name" is this field in the earlier rounds of the step (shared/engine/values.ts).

/** The names inside "$name" strings of calculation arguments ("$name?" optional, "$prev.name" the previous round). */
export function refsIn(x: unknown): string[] {
  if (typeof x === 'string') return x.startsWith('$') ? [x.slice(1).replace(/^(prev|earlier)\./, '').replace(/\?$/, '')] : [];
  if (Array.isArray(x)) return x.flatMap(refsIn);
  if (x && typeof x === 'object') return Object.values(x).flatMap(refsIn);
  return [];
}

/** Problems in a block description; empty when it can be used. */
export function blockProblems(b: Block): string[] {
  const p: string[] = [];
  const parsed = blockSchema.safeParse(b);
  if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  const names = new Set<string>();
  for (const x of [...b.fields, ...b.settings, ...b.calcs]) {
    if (names.has(x.name)) p.push(`"${x.name}" is used twice`);
    names.add(x.name);
  }
  const settings = new Set(b.settings.map((s) => s.name));
  for (const f of b.fields) {
    if (f.kind === 'number' && !f.unit) p.push(`field ${f.name}: a number needs a unit`);
    if (f.unit?.startsWith('$') ? !settings.has(f.unit.slice(1)) : f.unit !== undefined && !findUnit(f.unit)) p.push(`field ${f.name}: unknown unit ${f.unit}`);
    if (f.kind === 'choice' && !f.options?.length) p.push(`field ${f.name}: a choice needs options`);
    if (f.qc && (f.kind !== 'number' || f.count !== undefined)) p.push(`field ${f.name}: only a single number is an in-process result from QLIMS`);
  }
  for (const s of b.settings) if (s.options && (s.kind !== 'text' || !s.options.length)) p.push(`setting ${s.name}: only a text setting has a list`);
  for (const s of b.settings) if (s.notBatch && s.kind !== 'quantity') p.push(`setting ${s.name}: only a quantity setting is marked not a batch quantity`);
  const known = new Set([...b.fields.map((f) => f.name), ...b.settings.map((s) => s.name)]);
  // "$prev.name" reads the previous round, so it may name any calculation of the block, this one included (a running
  // total over rounds), as the engine reads it (port from TrueBatch Oral Liquids).
  const all = new Set([...known, ...b.calcs.map((c) => c.name)]);
  const prev = (x: unknown): string[] => (typeof x === 'string' ? (x.startsWith('$prev.') ? [x.slice(6).replace(/[?]$/, '')] : [])
    : Array.isArray(x) ? x.flatMap(prev) : x && typeof x === 'object' ? Object.values(x).flatMap(prev) : []);
  for (const c of b.calcs) {
    if (!(c.template in TEMPLATES)) p.push(`calculation ${c.name}: unknown template ${c.template}`);
    const fromPrev = new Set(prev(c.args));
    for (const r of refsIn(c.args)) if (!known.has(r) && !(fromPrev.has(r) && all.has(r))) p.push(`calculation ${c.name}: "$${r}" is not a field, setting or earlier calculation`);
    known.add(c.name);
  }
  if (b.stop && !b.calcs.some((c) => c.name === b.stop)) p.push(`stop: no calculation ${b.stop}`);
  return p;
}
