import { describe, expect, it } from 'vitest';
import { callTemplate, headline } from '../shared/engine/index.js';

// Round 4 (API TA260014 / TA260016, regression of 1.28.15 "totals as written"): a running total of one weighed value
// keeps the weighed decimals in its headline ("Total wet cake: 15.400 kg", not "15.4 kg").
describe('round 4: totals keep the weighed decimals', () => {
  it('the headline of a total of one value written "15.400 kg" is "15.400 kg"; of two it is the end of the worked line', () => {
    const one = callTemplate('T2', { values: [{ value: '15.400', unit: 'kg' }], unit: 'kg' });
    expect(one).toMatchObject({ ok: true, shown: '15.400 kg' });
    expect(headline(one as never)).toBe('15.400 kg');
    expect(headline(callTemplate('T2', { values: [{ value: '10.000', unit: 'kg' }, { value: '3.300', unit: 'kg' }], unit: 'kg' }) as never)).toBe('13.300 kg');
  });
});

describe('round 4: demo skip and record words', () => {
  it('G9: a demo skip is offered for a minimum, never for a maximum (hold time or time limit)', async () => {
    const { skippable } = await import('../shared/engine/batch.js');
    expect(skippable({ kind: 'minimum', state: 'running' })).toBe(true);
    expect(skippable({ kind: 'periodic', state: 'due soon' })).toBe(true);
    expect(skippable({ kind: 'hold', state: 'running' })).toBe(false);
    expect(skippable({ kind: 'hold', state: 'due soon' })).toBe(false);
  });

  it('a recorded count of one is in the singular ("1 pack"; "2 packs"; "1 nos" stays)', async () => {
    const { valueText } = await import('../server/batch-record.js');
    expect(valueText({ value: '1', unit: 'packs' })).toBe('1 pack');
    expect(valueText({ value: '2', unit: 'packs' })).toBe('2 packs');
    expect(valueText({ value: '1', unit: 'units' }, 'nos')).toBe('1 nos');
    expect(valueText({ value: '1', unit: 'kg' })).toBe('1 kg');
  });
});
