import { describe, expect, it } from 'vitest';
import { blocking, finishedApiChecks, finishedApis } from '../shared/master/checks.js';
import { describeMaster } from '../web/src/designer/describe.js';
import { answerDoc } from '../web/src/designer/model.js';
import { api } from './engine-fixture.js';
import { Dec, roundedText } from '../shared/templates/index.js';
import { callTemplate } from '../shared/engine/templates.js';

// Fix S6 (screen round part 2, lead decision): a starting material that is itself a finished API asks, under TA-25,
// whether its lots' retest date carries to the batch. Never ticked for the author.

const masters = [
  { state: 'effective', header: { productItemId: 'mat-ksm' } },
  { state: 'draft', header: { productItemId: 'mat-draft' } },
  { state: 'superseded', header: { productItemId: 'mat-old' } },
];

describe('fix S6: retest of a reprocessed API (TA-25)', () => {
  it('a finished API is the product of an effective master here, or an API in master data', () => {
    const f = finishedApis(masters, [{ itemId: 'mat-api', category: 'API' }, { itemId: 'mat-x', category: 'starting' }, { itemId: 'mat-y', category: null }]);
    expect([...f].sort()).toEqual(['mat-api', 'mat-ksm']);
  });

  it('asks about a starting material that is a finished API, without "Finished API lot" ticked', () => {
    const d = api();
    const i = d.formula.findIndex((l) => l.key === 'ksm');
    const [p, ...rest] = finishedApiChecks(d, finishedApis(masters));
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ level: 'warning', rule: 'TA-25', path: `formula[${i}].carriesRetest` });
    expect(p!.message).toBe('MAT-001 is a finished API: should its lots\' retest date carry to the batch (blend/reprocess)? Tick "Finished API lot" or answer why not.');
    expect(p!.question).toMatchObject({ key: 'finished-api/ksm', options: ['retest not carried'], needsReason: true });
    expect(blocking(p!)).toBe(true);
    // Never ticked for the author.
    expect(d.formula[i]!.carriesRetest).toBeUndefined();
  });

  it('ticking the box, or answering why not, settles it; the answer reads in the plain view', () => {
    const d = api();
    const i = d.formula.findIndex((l) => l.key === 'ksm');
    const ticked = { ...d, formula: d.formula.map((l, j) => (j === i ? { ...l, carriesRetest: true as const } : l)) };
    expect(finishedApiChecks(ticked, finishedApis(masters))).toEqual([]);
    const p = finishedApiChecks(d, finishedApis(masters))[0]!;
    expect(blocking(finishedApiChecks(answerDoc(d, p, 'retest not carried', ''), finishedApis(masters))[0]!)).toBe(true);
    const answered = answerDoc(d, p, 'retest not carried', 'a new crystallisation: a new retest period');
    const q = finishedApiChecks(answered, finishedApis(masters))[0]!;
    expect(blocking(q)).toBe(false);
    const plain = describeMaster(answered).find((s) => s.key === 'answers')!.lines.map((l) => l.text).join('\n');
    expect(plain).toMatch(/MAT-001 is a finished API.*Answered: retest not carried\. Reason: a new crystallisation/);
  });

  it('says nothing about a material that is not a finished API, nor about a reagent', () => {
    const d = api();
    expect(finishedApiChecks(d, finishedApis(masters.slice(1)))).toEqual([]);
    const amine = d.formula.find((l) => l.role !== 'starting material')!;
    expect(finishedApiChecks(d, new Set([amine.materialItemId]))).toEqual([]);
  });
});

describe('fix S6 (D6): a small target exact at the unit\'s decimals reads like the others', () => {
  it('0.30 kg of carbon is "0.300 kg", not "0.3000 kg"; a small value that needs them keeps 4 significant figures', () => {
    expect(roundedText(new Dec('0.3'), 'kg', 3)).toBe('0.300 kg');
    expect(roundedText(new Dec('0.0125').times(24), 'kg', 3)).toBe('0.300 kg');
    expect(roundedText(new Dec('0.04028'), 'kg', 3)).toBe('0.04028 kg');
    expect(roundedText(new Dec('0.101415'), 'kg', 3)).toBe('0.1014 kg');
    expect(roundedText(new Dec('24'), 'kg', 3)).toBe('24.000 kg');
  });
  it('the weighing check reads "0.300 kg is 0.0 % from 0.300 kg"', () => {
    const r = callTemplate('C1', { value: '0.300 kg', around: { centre: '0.3 kg', name: 'target', centreDecimals: 3, plusMinusPercent: '5.0' } }) as { ok: boolean; shown: string };
    expect(r.ok).toBe(true);
    expect(r.shown).toMatch(/from 0\.300 kg \(target\)/);
    expect(r.shown).not.toMatch(/0\.3000/);
  });
});
