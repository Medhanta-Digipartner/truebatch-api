import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { masterChecks } from '../shared/master/checks.js';
import { masterSchema, type MasterDoc } from '../shared/master/schema.js';
import { requirements } from '../shared/engine/dispense.js';
import { lineWords, refWords, stageWords, withoutLine, withoutStage, withoutStep } from '../shared/master/refs.js';
import { signedVersionText } from '../web/src/designer/Review.js';
import { describeMaster } from '../web/src/designer/describe.js';
import { FormulaTable } from '../web/src/designer/Formula.js';
import { StepSettings } from '../web/src/designer/StepSettings.js';
import type { MasterData } from '../web/src/api-designer.js';
import { api, ev } from './engine-fixture.js';

// Screen round part 3 (2 Dec 2026, port of the Tablets fix): (a) a weighing of a line adjusted for the lot at its plain
// batch quantity is refused by the master check; (c) a lot recorded while the target is not known is named in the
// reason MMS shows; D7 (sign dialogs group the batch size) and D8 (a removed item named by its name, not its key).
// TrueBatch API has no compensating filler, so the Tablets engine part (b) does not apply.

const errors = (d: MasterDoc) => masterChecks(d).filter((p) => p.level === 'error').map((p) => `${p.path}: ${p.message}`);
const at = (d: MasterDoc, stage: string, step?: string) => {
  const si = d.stages.findIndex((s) => s.key === stage);
  return { si, ti: step === undefined ? -1 : d.stages[si]!.steps.findIndex((t) => t.key === step) };
};
/** The fixture with the starting material (adjusted for its assay) weighed at its plain batch quantity. */
const plainKsm = () => {
  const d = api();
  const { si, ti } = at(d, 'step1', 'weigh-ksm');
  const w = d.stages[si]!.steps[ti]!;
  d.stages[si]!.steps[ti] = { ...w, settings: { ...w.settings, target: { formula: 'ksm' } } };
  return d;
};

describe('(a) the master check refuses a plain weighing of a line adjusted for the lot', () => {
  it('names the step and the material, says why and how to fix it', () => {
    expect(errors(api()).join('\n')).not.toMatch(/plain batch quantity/);
    const p = masterChecks(plainKsm()).find((x) => /plain batch quantity/.test(x.message))!;
    expect(p).toMatchObject({ level: 'error', rule: 'TA-13', path: 'stages[1].steps[0].settings.target' });
    expect(p.message).toBe('Step 1: condensation › 1. Weigh a material: Examplol acid: the target quantity is the plain batch quantity of Examplol acid, '
      + "but the line is adjusted for the lot's assay: pick \"Examplol acid, adjusted for the lot\" in Step 1: condensation › 1. Weigh a material: Examplol acid");
  });

  it('a salt factor or an overage counts too; a line without an adjustment, or a charge step, is not refused', () => {
    const d = plainKsm();
    d.formula[0] = { ...d.formula[0]!, adjust: { overage: { percent: '2.0' } } };
    expect(errors(d).join('\n')).toMatch(/plain batch quantity of Examplol acid, but the line has an overage/);
    const n = plainKsm();
    n.formula = n.formula.map(({ adjust: _, ...l }) => l);
    n.stages = n.stages.map((s) => ({ ...s, steps: s.steps.map((t) => ({ ...t, settings: Object.fromEntries(Object.entries(t.settings).map(([k, v]) => [k, typeof v === 'object' && 'formula' in v ? { formula: v.formula } : v])) })) }));
    expect(errors(n).join('\n')).not.toMatch(/plain batch quantity/);
    // The charge step names the starting material plainly (its material, not a weighed quantity): no refusal.
    expect(api().stages[1]!.steps.find((t) => t.key === 'charge-ksm')!.settings.material).toEqual({ formula: 'ksm' });
  });
});

describe('(c) a lot recorded while the target is not known is named for MMS', () => {
  it('a weighing by equivalents of a key input not charged yet: the reason says the batch record has the lot', () => {
    // The amine weighed by equivalents, not adjusted for its lot: its target waits for the key input as charged.
    const d = api();
    d.formula[1] = { ...d.formula[1]!, adjust: undefined };
    const { si, ti } = at(d, 'step1', 'weigh-amine');
    const w = d.stages[si]!.steps[ti]!;
    d.stages[si]!.steps[ti] = { ...w, settings: { ...w.settings, target: { formula: 'amine' } } };
    const WAIT = 'per-kg or equivalents target: needs the key input quantity (Examplol acid) charged in the batch record';
    expect(requirements(d, [], new Date()).find((q) => q.lineKey === 'amine')!.reason).toBe(WAIT);
    const events = [ev('started', '1.1.1.1'), ev('value', '1.1.1.1', { payload: { values: { lot: 'AMN-7' } } })];
    expect(requirements(d, events, new Date()).find((q) => q.lineKey === 'amine')).toMatchObject({ target: null, reason: `lot AMN-7 recorded in the batch record; ${WAIT}` });
  });

  it('a target of the lot is not prefixed: its reason already depends on the lot', () => {
    const events = [ev('started', '1.1.0.1'), ev('value', '1.1.0.1', { payload: { values: { lot: 'KSM-1' } } })];
    expect(requirements(api(), events, new Date()).find((q) => q.lineKey === 'ksm')!.reason).not.toMatch(/^lot KSM-1 recorded/);
  });
});

describe('D7 and D8', () => {
  it('D7: the sign dialogs name the batch size grouped, as the page', () => {
    const d = api();
    expect(signedVersionText(d, 1)).toBe('version 1, 100.0 kg of API');
    d.header.batchSize = '12500';
    expect(signedVersionText(d, 2)).toBe('version 2, 12,500 kg of API');
    expect(describeMaster(d).find((s) => s.key === 'header')!.lines.find((l) => l.key === 'batch')!.text).toBe('Batch size 12,500 kg of API expected.');
  });

  it('D8: a removed line is named by its name in the checks, the step title and the step settings; the key only when no name is known', () => {
    const d = api();
    const out = withoutLine(d, d.formula.findIndex((l) => l.key === 'ksm'));
    expect(out.removed).toEqual({ 'line:ksm': 'Examplol acid' });
    expect(masterSchema.parse(out).removed).toEqual({ 'line:ksm': 'Examplol acid' });
    expect(lineWords(out, 'ksm')).toBe('Examplol acid (removed)');
    expect(errors(out).join('\n')).toMatch(/Examplol acid \(removed\) is no longer in the formula/);
    expect(errors(out).join('\n')).not.toMatch(/\bksm \(removed\)/);
    expect(lineWords(d, 'gone')).toBe('gone (removed)');
    const c = at(out, 'step1', 'charge-ksm');
    expect(renderToStaticMarkup(createElement(StepSettings, { doc: out, si: c.si, ti: c.ti, onChange: () => {} }))).toMatch(/<option value="ksm" selected="">Examplol acid \(removed\)<\/option>/);
    expect(describeMaster(out).find((s) => s.key === 'removed')).toEqual({ key: 'removed', title: 'Removed items (names kept for the messages)', lines: [{ key: 'line:ksm', text: 'Material removed: Examplol acid.' }] });
  });

  it('D8: a removed stage and step are named by their names in the messages and the formula table', () => {
    const d = api();
    d.stages[at(d, 'salt').si]!.steps[at(d, 'salt', 'yield').ti]!.settings.theoretical = { ref: 'step1/yield/output' };
    const noYield = withoutStep(d, at(d, 'step1').si, at(d, 'step1', 'yield').ti);
    expect(noYield.removed).toEqual({ 'step:step1/yield': 'Stage yield' });
    expect(refWords(noYield, 'step1/yield/output')).toBe('Step 1: condensation › Stage yield (removed) › output');
    const noStage = withoutStage(d, at(d, 'step1').si);
    expect(stageWords(noStage, 'step1')).toBe('Step 1: condensation (removed)');
    expect(errors(noStage)).toContain('stages[1].steps[1].settings.theoretical: Step 1: condensation (removed) › Stage yield › output is no longer in the master: pick another value');
    const salt = withoutStage(api(), at(api(), 'salt').si);
    const md = { materials: [], equipment: [] } as unknown as MasterData;
    expect(renderToStaticMarkup(createElement(FormulaTable, { doc: salt, onChange: () => {}, md, masters: [], onSelect: () => {}, problems: [] })))
      .toMatch(/<option value="salt" selected="">Step 2: salt formation \(removed\)<\/option>/);
  });
});
