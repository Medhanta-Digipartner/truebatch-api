/**
 * Fix S5 (2 Dec 2026, port of the Tablets fix): the places where one part of a master names another by its key, the
 * words people read for them (the name, never the key), and the removal of a line, stage or step together with the
 * references that only make sense while it is there. One place for all of it, so no screen leaves a stale key behind.
 *
 * References by key in a master (TrueBatch API):
 *  - formula line → stage: `stage` (the stage that charges it; required);
 *  - step → formula line: a setting `{ formula: key }` (the material weighed, charged or used as a wash; a batch
 *    quantity);
 *  - step → an earlier step (of this or an earlier stage): a setting `{ ref: "stage/step/name" }`;
 *  - step → a step of the same stage: `orderAfter`;
 *  - stage → stage: `uses[]` (the intermediates it uses; also the key input of a stage without a starting material);
 *  - the answers to warnings, keyed by the warning and its line ("salt-factor/<line>") or stage and step
 *    ("order/<stage>/<step>").
 *
 * Removing an item drops the references that only qualify it (an order rule, a stage's "uses", an answer). A step
 * setting that points at it is LEFT: the step may exist for it ("Weigh Toluene"), and clearing it would change silently
 * what the step does; a formula line charged in a removed stage is LEFT too (the material stays in the formula). The
 * master check names them ("… (removed)") and the screens list them, so the author re-points them or removes them.
 */
import { findBlock } from '../blocks/index.js';
import { stepTitle } from '../engine/batch.js';
import { goneWords, materialLines, type MasterDoc, type Stage } from './schema.js';

/** The words for a key that names nothing any more. */
export const removedWords = (key: string) => `${key} (removed)`;

/** A formula line by its name; a key that names none, as "<its kept name> (removed)" (D8), else "key (removed)". */
export function lineWords(doc: MasterDoc, key: string): string {
  return materialLines(doc).find((l) => l.key === key)?.name || goneWords(doc, 'line', key);
}
/** A stage by its name; a key that names none, as "<its kept name> (removed)" (D8), else "key (removed)". */
export function stageWords(doc: MasterDoc, key: string): string {
  return doc.stages.find((s) => s.key === key)?.name || goneWords(doc, 'stage', key);
}
/** A step by its number and title in its stage ("2. Charge a material: Toluene (SOL-TOL)"), or "key (removed)". */
export function stepWords(doc: MasterDoc, stage: Stage | undefined, key: string): string {
  const j = stage?.steps.findIndex((t) => t.key === key) ?? -1;
  return j < 0 ? goneWords(doc, 'step', `${stage?.key ?? ''}/${key}`) : `${j + 1}. ${stepTitle(doc, stage!.steps[j]!)}`;
}
/** An earlier step's value ("stage/step/name") in words: "Reaction › Charge a material: Toluene (SOL-TOL) › Volume". */
export function refWords(doc: MasterDoc, ref: string): string {
  const [sk = '', tk = '', name = ''] = ref.split('/');
  const s = doc.stages.find((x) => x.key === sk);
  // Screen round part 3 (D8): a removed stage or step by its name, when the draft kept it.
  if (!s) return `${goneWords(doc, 'stage', sk)} › ${goneWords(doc, 'step', `${sk}/${tk}`).replace(/ \(removed\)$/, '')} › ${name}`;
  const t = s.steps.find((x) => x.key === tk);
  if (!t) return `${s.name} › ${goneWords(doc, 'step', `${sk}/${tk}`)} › ${name}`;
  const b = findBlock(t.block);
  const f = b && [...b.fields, ...b.calcs].find((x) => x.name === name);
  return `${s.name} › ${stepTitle(doc, t)} › ${f?.label ?? removedWords(name)}`;
}

// The answers keyed by a formula line ("<kind>/<line>") and by a stage and step ("<kind>/<stage>/<step>").
const LINE_ANSWERS = ['class-1', 'salt-factor', 'solvent-wet'];
const STEP_ANSWERS = ['order', 'two-sided'];

/** The answers whose line, or stage and step, is still in the master (an answer to a removed item is dropped). */
function keptAnswers(doc: MasterDoc): MasterDoc {
  if (!doc.answers) return doc;
  const kept = Object.entries(doc.answers).filter(([k]) => {
    const [kind = '', a = '', b = ''] = k.split('/');
    if (LINE_ANSWERS.includes(kind)) return doc.formula.some((l) => l.key === a);
    if (STEP_ANSWERS.includes(kind)) return doc.stages.some((s) => s.key === a && s.steps.some((t) => t.key === b));
    return true;
  });
  if (kept.length === Object.keys(doc.answers).length) return doc;
  const { answers: _, ...rest } = doc;
  return kept.length ? { ...rest, answers: Object.fromEntries(kept) } : rest;
}

/** The draft with the names of removed items kept (D8), so a reference left to one reads by its name. */
function keepName(doc: MasterDoc, entries: [string, string | undefined][]): MasterDoc {
  const add = entries.filter((e): e is [string, string] => !!e[1]);
  return add.length ? { ...doc, removed: { ...doc.removed, ...Object.fromEntries(add) } } : doc;
}

/** Removes formula line i and its answers. Step settings that name it stay (see above); its name is kept (D8). */
export function withoutLine(doc: MasterDoc, i: number): MasterDoc {
  const l = doc.formula[i];
  if (l) doc = keepName(doc, [[`line:${l.key}`, l.name]]);
  return keptAnswers({ ...doc, formula: doc.formula.filter((_, j) => j !== i) });
}

/**
 * Removes stage i, and with it every other stage's "uses" of it (screen round 2 Dec 2026, B2) and its answers. A step
 * that reads one of its values, and a formula line charged in it, stay: the master check names them.
 */
export function withoutStage(doc: MasterDoc, i: number): MasterDoc {
  const gone = doc.stages[i]?.key;
  const st = doc.stages[i];
  if (st) doc = keepName(doc, [[`stage:${st.key}`, st.name], ...st.steps.map((t): [string, string] => [`step:${st.key}/${t.key}`, stepTitle(doc, t)])]);
  const stages = doc.stages.filter((_, j) => j !== i)
    .map((s) => (gone !== undefined && s.uses.includes(gone) && !doc.stages.some((x, j) => j !== i && x.key === gone) ? { ...s, uses: s.uses.filter((k) => k !== gone) } : s));
  return keptAnswers({ ...doc, stages });
}

/**
 * Removes step ti of stage si, and with it the order rule of a step of the same stage that must come after it, and its
 * answers. A step that reads one of its values stays: the master check names it.
 */
export function withoutStep(doc: MasterDoc, si: number, ti: number): MasterDoc {
  if (doc.stages[si]?.steps[ti]) doc = keepName(doc, [[`step:${doc.stages[si]!.key}/${doc.stages[si]!.steps[ti]!.key}`, stepTitle(doc, doc.stages[si]!.steps[ti]!)]]);
  const stage = doc.stages[si];
  if (!stage) return doc;
  const gone = stage.steps[ti]?.key;
  const steps = stage.steps.filter((_, j) => j !== ti).map((t) => {
    if (gone === undefined || t.orderAfter !== gone || stage.steps.some((x, j) => j !== ti && x.key === gone)) return t;
    const { orderAfter: _, ...rest } = t;
    return rest;
  });
  return keptAnswers({ ...doc, stages: doc.stages.map((s, j) => (j === si ? { ...s, steps } : s)) });
}
