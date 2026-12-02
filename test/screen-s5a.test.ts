import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { stepTitle } from '../shared/engine/batch.js';
import { masterChecks } from '../shared/master/checks.js';
import type { MasterDoc } from '../shared/master/schema.js';
import { FormulaTable } from '../web/src/designer/Formula.js';
import { StepSettings } from '../web/src/designer/StepSettings.js';
import { lineWords, refWords, withoutLine, withoutStage, withoutStep } from '../web/src/designer/model.js';
import type { MasterData } from '../web/src/api-designer.js';
import { api } from './engine-fixture.js';

// Fix S5 (screen round 2 Dec 2026, port of the Tablets S2 and D5): removing a line, stage or step cleans every reference
// to it in one place; a reference to a key that is gone shows on the screen to clear, and every message names it.

const messages = (d: MasterDoc) => masterChecks(d).map((p) => `${p.path}: ${p.message}`);
const at = (d: MasterDoc, stage: string, step?: string) => {
  const si = d.stages.findIndex((s) => s.key === stage);
  return { si, ti: step === undefined ? -1 : d.stages[si]!.steps.findIndex((t) => t.key === step) };
};
const md = { materials: [], equipment: [] } as unknown as MasterData;
/** The fixture with the salt stage's yield on the output of step 1's yield (a reference to an earlier step). */
const withRef = () => {
  const d = api();
  const { si, ti } = at(d, 'salt', 'yield');
  d.stages[si]!.steps[ti]!.settings.theoretical = { ref: 'step1/yield/output' };
  return d;
};

describe('fix S5: references by key', () => {
  it('removing a formula line drops its answers; the steps for it stay, named by the check and their title', () => {
    const d = api();
    d.answers = { 'salt-factor/amine': { about: 'x', choice: 'y', reason: '' }, 'solvent-wet/toluene': { about: 'x', choice: 'y', reason: '' } };
    const out = withoutLine(d, d.formula.findIndex((l) => l.key === 'amine'));
    expect(out.formula.map((l) => l.key)).not.toContain('amine');
    expect(Object.keys(out.answers ?? {})).toEqual(['solvent-wet/toluene']);
    const { si, ti } = at(out, 'step1', 'weigh-amine');
    expect(out.stages[si]!.steps[ti]!.settings.target).toEqual({ formula: 'amine', adjusted: true });
    const m = messages(out).join('\n');
    expect(m).toMatch(/Exampline \(removed\) is no longer in the formula: pick another (quantity|material)/);
    expect(m).not.toMatch(/No formula line/);
    expect(stepTitle(out, out.stages[si]!.steps[ti]!)).toMatch(/Exampline \(removed\)$/);
  });

  it('removing a stage clears the other stages\' "uses" and its answers; its lines stay, their stage shown as removed to re-pick', () => {
    const d = api();
    d.answers = { 'order/salt/crystallise': { about: 'x', choice: 'y', reason: 'z' }, 'order/step1/react': { about: 'x', choice: 'y', reason: 'z' } };
    const out = withoutStage(d, at(d, 'salt').si);
    expect(out.stages.some((s) => s.uses.includes('salt'))).toBe(false);
    expect(Object.keys(out.answers ?? {})).toEqual(['order/step1/react']);
    expect(out.formula.filter((l) => l.stage === 'salt').map((l) => l.key)).toEqual(['hcl', 'ipa']);
    const m = messages(out).join('\n');
    expect(m).not.toMatch(/is not an earlier stage/);
    expect(m).toContain('Hydrochloric acid 35 % is charged in Step 2: salt formation (removed), no longer a stage of this master: pick its stage');
    const html = renderToStaticMarkup(createElement(FormulaTable, { doc: out, onChange: () => {}, md, masters: [], onSelect: () => {}, problems: [] }));
    expect(html).toMatch(/<option value="salt" selected="">Step 2: salt formation \(removed\)<\/option>/);
  });

  it('removing a step clears an order rule that names it and its answers; a later step that reads it is named', () => {
    const d = withRef();
    const { si } = at(d, 'step1');
    d.stages[si]!.steps.find((t) => t.key === 'dry')!.orderAfter = 'react';
    d.answers = { 'two-sided/step1/react': { about: 'x', choice: 'y', reason: 'z' } };
    const out = withoutStep(d, si, at(d, 'step1', 'react').ti);
    expect(out.stages[si]!.steps.find((t) => t.key === 'dry')!.orderAfter).toBeUndefined();
    expect(out.answers).toBeUndefined();
    const gone = withoutStep(out, si, at(out, 'step1', 'yield').ti);
    expect(messages(gone).join('\n')).toContain('Step 1: condensation › Stage yield (removed) › output is no longer in the master: pick another value');
    // The stale value shows in the step settings, named, so it can be re-pointed.
    const y = at(gone, 'salt', 'yield');
    expect(renderToStaticMarkup(createElement(StepSettings, { doc: gone, si: y.si, ti: y.ti, onChange: () => {} })))
      .toContain('Step 1: condensation › Stage yield (removed) › output</option>');
  });

  it('a removed material shows in the step settings as "(removed)", so it can be re-pointed', () => {
    const d = api();
    const out = withoutLine(d, d.formula.findIndex((l) => l.key === 'ksm'));
    const c = at(out, 'step1', 'charge-ksm');
    expect(renderToStaticMarkup(createElement(StepSettings, { doc: out, si: c.si, ti: c.ti, onChange: () => {} }))).toMatch(/<option value="ksm" selected="">Examplol acid \(removed\)<\/option>/);
    const w = at(out, 'step1', 'weigh-ksm');
    expect(renderToStaticMarkup(createElement(StepSettings, { doc: out, si: w.si, ti: w.ti, onChange: () => {} }))).toMatch(/<option value="fa:ksm" selected="">Examplol acid \(removed\)<\/option>/);
  });

  it('D5: messages name steps and materials, never a key; an answer given to the earlier wording still counts', () => {
    const d = api();
    const { si } = at(d, 'step1');
    const steps = d.stages[si]!.steps;
    steps.find((t) => t.key === 'dry')!.orderAfter = 'yield';
    const p = masterChecks(d).find((x) => x.question?.key === 'order/step1/dry')!;
    expect(p.message).toMatch(/^Step \d+\. .+ is order-critical: it must come after step \d+\. .+ in Step 1: condensation, and it no longer does/);
    expect(p.message).not.toMatch(/Step dry|step yield/);
    d.answers = { 'order/step1/dry': { about: 'Step dry is order-critical: it must come after step yield in Step 1: condensation, and it no longer does. Put it back, or confirm the new order with the reason.', choice: 'new order confirmed', reason: 'validated' } };
    expect(masterChecks(d).find((x) => x.question?.key === 'order/step1/dry')!.question!.answer).toBeDefined();
    expect(lineWords(d, 'ksm')).toBe('Examplol acid');
    expect(lineWords(d, 'gone')).toBe('gone (removed)');
    expect(refWords(withRef(), 'step1/yield/output')).toMatch(/^Step 1: condensation › .+ › /);
  });
});
