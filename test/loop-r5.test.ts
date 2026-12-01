import { describe, expect, it } from 'vitest';
import { headline } from '../shared/engine/plain.js';
import { store } from '../shared/engine/values.js';
import { c1WithinLimits } from '../shared/templates/series.js';

// Loop round 5 (1 Dec 2026), display items found in TA260019 / TA260017.
describe('loop round 5: figures as written', () => {
  it('D15: a difference from a target is shown to 1 decimal at least, as everywhere ("0.0 %"), whatever decimals the ± band is written with', () => {
    const wash = c1WithinLimits({ value: '10.0 L', around: { centre: '10 L', name: 'wash per load', plusMinusPercent: '10' } });
    expect(wash.ok && wash.shown).toBe('10.0 L is 0.0 % from 10 L (wash per load); limit ± 10 %: within limits');
    expect(headline(store(wash))).toBe('0.0 %');
    const off = c1WithinLimits({ value: '10.3 L', around: { centre: '10 L', name: 'wash per load', plusMinusPercent: '10' } });
    expect(off.ok && off.shown).toBe('10.3 L is +3.0 % from 10 L (wash per load); limit ± 10 %: within limits');
    // The band written in whole per cent decides at whole per cent (rounding at limits): said when it decides.
    const edge = c1WithinLimits({ value: '11.04 L', around: { centre: '10 L', name: 'wash per load', plusMinusPercent: '10' } });
    expect(edge.ok && edge.shown).toBe('11.04 L is +10.4 % from 10 L (wash per load), +10 % as the limit is written; limit ± 10 %: within limits');
    expect(headline(store(edge))).toBe('+10.4 %');
    const out = c1WithinLimits({ value: '11.06 L', around: { centre: '10 L', name: 'wash per load', plusMinusPercent: '10' } });
    expect(out.ok && out.check!.pass).toBe(false);
    // Written to 1 decimal: as before.
    const charge = c1WithinLimits({ value: '120.0 L', around: { centre: '120.00 L', name: 'target', plusMinusPercent: '1.0' } });
    expect(charge.ok && charge.shown).toBe('120.0 L is 0.0 % from 120.00 L (target); limit ± 1.0 %: within limits');
  });

  it('D11: a reading typed in the step is shown as typed (no "rounded to 0 decimals = 13 kg/h" line); the rounded figure only where it decides', () => {
    const typed = (value: string) => store(c1WithinLimits({ value: { value, unit: 'kg/h', reading: true } as never, limit: { low: '10', high: '15', unit: 'kg/h' } }));
    const r = typed('12.5');
    expect(r.ok && r.check!.shown).toBe('12.5 kg/h; limit 10 to 15 kg/h: within limits');
    expect(headline(r)).toBe('12.5 kg/h');
    const edge = typed('15.4');
    expect(edge.ok && edge.check!.shown).toBe('15.4 kg/h (15 kg/h as the limit is written); limit 10 to 15 kg/h: within limits');
    const out = typed('15.5');
    expect(out.ok && out.check!.shown).toBe('15.5 kg/h; limit 10 to 15 kg/h: OUT OF LIMITS (above the upper limit)');
    // A worked-out value still says its rounding.
    const w = c1WithinLimits({ value: '99.009 %', limit: { low: '97.0', high: '100.5', unit: '%' } });
    expect(w.ok && w.shown).toBe('99.009 % rounded to 1 decimal (as the limit is written) = 99.0 %; limit 97.0 to 100.5 %: within limits');
  });
});
