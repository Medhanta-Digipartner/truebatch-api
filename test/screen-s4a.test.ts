import { describe, expect, it } from 'vitest';
import { findBlock } from '../shared/blocks/index.js';
import { qtyText, unitOptions, workedText } from '../web/src/designer/model.js';

// Screen round 2 Dec 2026 (ports of the Capsules display items D2, D3).

describe('screen round 2 Dec 2026 (ports from Capsules)', () => {
  it('D2: the calculation preview: no trailing zeros, thousands separators, no material name at the end of a line', () => {
    expect(['0.52', '0.04', '0.02014', '1.2625'].map((value) => qtyText({ ok: true, value, unit: 'kg', shown: '' })))
      .toEqual(['0.520 kg', '0.040 kg', '0.02014 kg', '1.263 kg']);
    expect(workedText('25.0 kg × 20000 = 500.000 kg Toluene', 'Toluene')).toBe('25.0 kg × 20,000 = 500.000 kg');
  });

  it('D3: a material step\'s unit list has no dosage form units ("tablets"); other steps every unit; the value set stays offered', () => {
    const issue = findBlock({ id: 'pack-material-issue', version: 1 })!;
    expect(unitOptions(issue)).not.toContain('tablets');
    expect(unitOptions(issue)).toContain('units');
    expect(unitOptions(issue, 'tablets')).toContain('tablets');
    expect(unitOptions(findBlock({ id: 'check', version: 1 })!)).toContain('tablets');
  });
});
