/**
 * A master version is ONE JSON document: the header, the formula, and the stages in order with their steps in order.
 * This schema checks only its shape; whether it makes a good master is for checks.ts. A draft may be incomplete.
 */
import { z } from 'zod';

const decimal = z.string().regex(/^\d+(\.\d+)?$/, 'a plain decimal, e.g. "250.0"');
export const keySchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'lower-case letters, digits and -');
const text = (max = 200) => z.string().trim().max(max);

export const limitSchema = z.object({
  low: z.string().optional(), high: z.string().optional(), unit: z.string(),
  lowStrict: z.boolean().optional(), highStrict: z.boolean().optional(),
  alertLow: z.string().optional(), alertHigh: z.string().optional(),
}).strict();

// A step setting: a value as written ("0.5", "250.0 kg"), a limit, or a reference to an earlier step's field or
// calculation ("stage/step/name"), to a formula line (its batch quantity, adjusted when asked), to the header (the
// expected API in kg) or to the molar theoretical yield of the step's stage (T28).
export const HEADER_VALUES = ['batchSize'] as const;
export const settingValueSchema = z.union([
  text(),
  limitSchema,
  z.object({ ref: z.string().regex(/^[a-z0-9-]+\/[a-z0-9-]+\/[a-zA-Z0-9]+$/, 'stage/step/name') }).strict(),
  z.object({ formula: keySchema, adjusted: z.boolean().optional() }).strict(),
  z.object({ header: z.enum(HEADER_VALUES) }).strict(),
  z.object({ molar: z.literal(true) }).strict(),
]);

const flowSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  // Rounds of the same step until the stop check passes, at most maxRounds (then a deviation note is needed).
  z.object({ kind: z.literal('repeat-until'), maxRounds: z.number().int().min(1).max(500).optional(), stop: z.string().optional() }).strict(),
  z.object({ kind: z.literal('optional-with-reason') }).strict(),
  z.object({ kind: z.literal('qa-hold') }).strict(),
]);

export const stepSchema = z.object({
  key: keySchema,
  block: z.object({ id: z.string(), version: z.number().int().min(1) }).strict(),
  // The name people read (e.g. "Punch and die check — after compression"); without it, the block's name and material.
  name: text(120).optional(),
  instruction: text(4000).optional(),
  settings: z.record(z.string(), settingValueSchema).default({}),
  // The performer always signs; a second person checks when true.
  checker: z.boolean(),
  // The next step waits for the check (otherwise it opens when this step is done).
  waitForCheck: z.boolean().default(false),
  critical: z.boolean().default(false),
  minMinutes: z.number().int().positive().max(10_000).optional(),
  everyMinutes: z.number().int().positive().max(10_000).optional(),
  // F6 with a changing interval: after `afterMinutes` from the first round, a round every `everyMinutes` (F0030).
  everyMinutesLater: z.object({ afterMinutes: z.number().int().positive().max(10_000), everyMinutes: z.number().int().positive().max(10_000) }).strict().optional(),
  // F4 by a rule: the step is done only when the batch size is within the limit; otherwise it is not applicable, with
  // no operator choice.
  onlyIf: z.object({ header: z.enum(['batchSize']), limit: limitSchema }).strict().optional(),
  // Order-critical: this step must come after the step with this key in the same stage (F0318: the drug after the PVP).
  orderAfter: keySchema.optional(),
  flow: flowSchema.default({ kind: 'none' }),
  // Only trained people sign (owner, 17 Nov 2026): the skill Recruitment publishes (training_v1) that the performer and
  // the checker must hold, picked from Recruitment's list (typed only while the link is off). None: anyone may sign.
  training: z.object({ code: text(60).min(1), title: text(200).optional() }).strict().optional(),
}).strict();

export const stageSchema = z.object({
  key: keySchema,
  name: text().min(1),
  kind: z.enum(['normal', 'preparation', 'sub-batch']),
  count: z.number().int().min(2).max(50).optional(),
  roomTypes: z.array(text()).max(20).default([]),
  machineTypes: z.array(text()).max(50).default([]),
  role: text().default(''),
  // The intermediate the stage makes: its hold time, its molecular weight (T28: the molar theoretical yield, and the
  // equivalents of the stage that uses it), the quantity expected (kg: the planned input of the stage that uses it)
  // and the product molecules per molecule of the key input (default 1).
  produces: z.object({
    name: text().min(1), holdHours: z.number().positive().max(100_000).optional(),
    mw: decimal.optional(), expectedKg: decimal.optional(), perMol: decimal.optional(),
  }).strict().optional(),
  // Stages whose intermediate this stage uses (preparations must be closed first; their hold time ends here).
  uses: z.array(keySchema).max(20).default([]),
  steps: z.array(stepSchema).max(200),
}).strict();

const form = z.object({
  name: text().min(1), mw: decimal, moleculesPerUnit: z.number().int().min(1).optional(), hydrateOrSolvate: z.boolean().optional(),
  // The ion's charge, for a label claim in mEq (F0393).
  charge: z.number().int().min(1).max(4).optional(),
}).strict();

export const ROLES = ['starting material', 'reagent', 'solvent', 'catalyst', 'processing aid', 'packing material'] as const;
// The units of a formula line's quantity: per batch (kg, L, or a count of units: drums, liners, labels), or per kg of
// the stage's key input ("volumes").
export const LINE_UNITS = ['kg', 'L', 'units', 'L/kg', 'kg/kg'] as const;
/**
 * A formula line (TrueBatch API, plan 3c.2): one material charged in one stage, as a quantity per batch (kg or L), per
 * kg of the stage's key input, or in molar equivalents of the key input (T28). The key input of a stage is its
 * starting material, or the intermediate of the stage it uses (that needs no line).
 */
export const lineSchema = z.object({
  key: keySchema,
  materialItemId: z.string().min(1).max(100),
  code: text(),
  name: text(),
  stage: keySchema,
  role: z.enum(ROLES),
  quantity: decimal.optional(),
  unit: z.enum(LINE_UNITS).optional(),
  eq: decimal.optional(),
  // g/mol: of the starting material (its moles), of a line charged by equivalents.
  mw: decimal.optional(),
  // kg/L: a liquid charged by volume.
  density: decimal.optional(),
  // TA-24: a solvent the master allows to be charged recovered too: the recovered material of master data (its own
  // code, tested and released in MMS); the step takes a lot of either, and solvent sent to recovery becomes a lot of it.
  recovered: z.object({ materialItemId: z.string().min(1).max(100), code: text(), name: text() }).strict().optional(),
  // TA-25 (lead, screen round S1-2): a starting material that is a finished API (a blend or a reprocessing of released
  // API lots, whatever their item code): the earliest retest or expiry date of its lots used caps the batch's retest
  // date. Off by default: a synthesis from a key starting material or a crude intermediate is not capped (ICH Q7).
  carriesRetest: z.literal(true).optional(),
  // Settings of the adjustment templates, applied in this order: T11 salt factor, T9 potency or T18 content, T16 overage.
  adjust: z.object({
    // `factor`: the salt factor as written; only checked against the molecular weights, never used.
    salt: z.object({ from: form, to: form, factor: decimal.optional() }).strict().optional(),
    potency: z.object({
      basis: z.enum(['as is', 'anhydrous', 'dried', 'ignited', 'anhydrous and solvent-free']),
      standardIs: z.enum(['anhydrous', 'hydrate or solvate']).optional(),
      assayExpressedAs: z.enum(['anhydrous substance', 'hydrate']).optional(),
      potencyAs: z.enum(['parent', 'element']).optional(),
      assayAbove100: z.enum(['use', 'treat as 100']).optional(),
    }).strict().optional(),
    content: z.object({
      formulaQuantityIs: z.enum(['dry', 'wet']), nominalContent: z.string().optional(), contentSource: z.enum(['certificate', 'in-process result']).optional(),
      resultType: z.enum(['content', 'percent of theoretical']).optional(),
    }).strict().optional(),
    overage: z.object({ percent: decimal, maxPercent: decimal.optional() }).strict().optional(),
  }).strict().optional(),
}).strict();

/** The API master's header (plan 3c.1): the API as a material of master data, the API expected in kg, its retest period. */
export const headerSchema = z.object({
  productItemId: z.string().min(1).max(100),
  productCode: text(),
  productName: text(),
  batchSize: decimal,
  // g/mol of the API as isolated (salt, hydrate): the molar theoretical yield of the last stage (T28).
  mw: decimal.optional(),
  // TA-27: the retest date is the date of manufacture + this period, never typed.
  retestMonths: z.number().int().min(1).max(120),
  // A master of one step of a route whose intermediate goes to stores (plan question 2): its lot is an intermediate
  // lot in output_lot_v1, not an API lot.
  intermediate: z.boolean().optional(),
  // TA-11: the rooms of master data (codes) where the materials are weighed.
  dispensingRooms: z.array(text()).max(20).optional(),
}).strict();

// The author's answer to a calculation warning (checks.ts), keyed by the warning and its item. `about` is the warning
// as answered: when the warning reads differently (the item changed), it needs a new answer.
export const answerSchema = z.object({ about: text(1000), choice: text().min(1), reason: text(1000) }).strict();

export const masterSchema = z.object({
  header: headerSchema,
  formula: z.array(lineSchema).max(100),
  stages: z.array(stageSchema).max(50),
  answers: z.record(z.string().max(120), answerSchema).optional(),
  // Screen round part 3 (D8, port of the Tablets fix): the names of removed formula lines, stages and steps
  // ("line:<key>", "stage:<key>", "step:<stage>/<step>"), kept when they are removed, so a reference left to one is
  // named, not keyed.
  removed: z.record(z.string().max(90), z.string().max(300)).optional(),
}).strict();

export type MasterDoc = z.infer<typeof masterSchema>;

/** A removed item in words: its name when the draft kept it (D8), else its key; then "(removed)". */
export const goneWords = (doc: Pick<MasterDoc, 'removed'> | undefined, kind: 'line' | 'stage' | 'step', key: string): string =>
  `${doc?.removed?.[`${kind}:${key}`] ?? key.split('/').at(-1)} (removed)`;
export type Stage = z.infer<typeof stageSchema>;
export type Step = z.infer<typeof stepSchema>;
export type FormulaLine = z.infer<typeof lineSchema>;
export type SettingValue = z.infer<typeof settingValueSchema>;
export type Limit = z.infer<typeof limitSchema>;
export type Answer = z.infer<typeof answerSchema>;

/**
 * Round 4 (API TA260014: two purified water lines both read "Purified water" in the formula table): a line whose material
 * another line also uses may say which use it is after master data's name, "Purified water (wash of the toluene layer)".
 * The use as written there; '' when the name is master data's name alone.
 */
export const lineUse = (name: string, base: string): string =>
  name.startsWith(`${base} (`) && name.endsWith(')') ? name.slice(base.length + 2, -1) : '';
/** Whether another formula line uses this line's material. */
export const sharedMaterial = (doc: Pick<MasterDoc, 'formula'>, l: Pick<FormulaLine, 'materialItemId'>): boolean =>
  doc.formula.filter((x) => x.materialItemId === l.materialItemId).length > 1;

/** Every material a step may name: the formula lines. */
export const materialLines = (doc: MasterDoc): FormulaLine[] => doc.formula;

const PLACE_WORDS: Record<string, string> = { intragranular: 'intragranular', extragranular: 'extragranular', binder: 'binder solution', coating: 'coating', shell: 'shell' };
/**
 * Screen round 3 Dec 2026 (D12): what tells a line from another line of the same name (its stage: "Crystallisation"), for lists and titles where both appear; '' when no other line has its name. As a last resort its
 * place in the list ("line 3").
 */
export function lineQualifier(doc: MasterDoc, key: string): string {
  type Loose = { key: string; name: string; place?: string; layer?: number; stage?: string };
  const all = materialLines(doc) as unknown as Loose[];
  const i = all.findIndex((l) => l.key === key);
  const me = all[i];
  if (!me) return '';
  const twins = all.filter((x) => x.key !== key && x.name === me.name);
  if (!twins.length) return '';
  const layer = (x: Loose) => (x.place !== 'coating' ? x.layer : undefined);
  const parts: string[] = [];
  const stageName = (k: string) => doc.stages.find((s) => s.key === k)?.name ?? k;
  if (me.stage && twins.some((t) => t.stage !== me.stage)) parts.push(stageName(me.stage));
  if (layer(me) !== undefined && twins.some((t) => layer(t) !== layer(me))) parts.push(`layer ${layer(me)}`);
  if (me.place && twins.some((t) => t.place !== me.place)) parts.push(me.place === 'coating' && me.layer ? `coating layer ${me.layer}` : PLACE_WORDS[me.place] ?? me.place);
  else if (me.place === 'coating' && me.layer && twins.some((t) => t.layer !== me.layer)) parts.push(`coating layer ${me.layer}`);
  return parts.length ? parts.join(', ') : `line ${i + 1}`;
}
/** A line's name, with what tells it from another line of the same name (lineQualifier): "Methanol (Crystallisation)". */
export const lineName = (doc: MasterDoc, l: { key: string; name: string }): string => { const q = lineQualifier(doc, l.key); return q ? `${l.name} (${q})` : l.name; };

const formulaKey = (v: unknown) => (typeof v === 'object' && v !== null && 'formula' in v ? (v as { formula: string }).formula : undefined);
/**
 * The formula line (its key) a step takes its material from: its setting that names one. An isolation load's wash is a
 * lot of its wash solvent (loop round 1, 30 Nov 2026: the wash had no material when the wash per load was typed): the
 * line the master names as wash solvent, else the one of its wash quantity, else (older masters) its solvent recovered.
 * As db/migrations/0035 (material_use_v1).
 */
export function stepLineKey(st: Pick<Step, 'block' | 'settings'>): string | undefined {
  if (st.block.id === 'isolate') return formulaKey(st.settings.washSolvent) ?? formulaKey(st.settings.washTarget) ?? formulaKey(st.settings.solvent);
  for (const v of Object.values(st.settings)) { const k = formulaKey(v); if (k) return k; }
  return undefined;
}
/** The formula line a step takes its material from (stepLineKey). */
export const stepLine = (doc: MasterDoc, st: Pick<Step, 'block' | 'settings'>): FormulaLine | undefined => {
  const k = stepLineKey(st);
  return k === undefined ? undefined : materialLines(doc).find((l) => l.key === k);
};

// 'deleted': a draft deleted with a reason (port of Tablets A4, loop round 1); kept, no longer listed.
export const MASTER_STATES = ['draft', 'in_review', 'approved', 'effective', 'retired', 'deleted'] as const;
export type MasterState = (typeof MASTER_STATES)[number];
