import { describe, expect, it } from 'vitest';
import type { BlockField } from '../shared/blocks/format.js';
import { BLOCKS } from '../shared/blocks/index.js';
import { labAsked, limitSetting } from '../shared/engine/lims.js';

// Loop round 1 (30 Nov 2026, found in Injectables, same engine): a lab request asks QC only for the in-process tests the
// master asks for: an optional test with a fixed unit and a limit check goes to QC only when the master sets the limit.
describe('a lab request asks only the in-process tests the master asks for', () => {
  const fields: BlockField[] = [
    { name: 'ph', label: 'pH', kind: 'number', unit: 'pH', optional: true, qc: 'in_process' },
    { name: 'assay', label: 'Assay', kind: 'number', unit: '%', optional: true, qc: 'in_process' },
    { name: 'test', label: 'Lab test', kind: 'number', unit: '$unit', optional: true, qc: 'in_process' },
  ] as BlockField[];
  const calcs = [
    { template: 'C1', args: { value: '$ph?', limit: '$phLimit?' } },
    { template: 'C1', args: { value: '$assay?', limit: '$assayLimit?' } },
    { template: 'C1', args: { value: '$test?', limit: '$limit?' } },
  ];
  const block = { fields, calcs };
  it('asks an optional fixed-unit test only with its limit set; a test named by its unit as before', () => {
    expect(limitSetting(fields[0]!, calcs)).toBe('phLimit');
    expect(limitSetting(fields[2]!, calcs)).toBeNull();
    expect(['ph', 'assay', 'test'].filter((n) => labAsked(block, n, { phLimit: { min: '4', max: '5' } }))).toEqual(['ph', 'test']);
  });
  it('every in-process test of the real blocks that has no such limit is asked as before', () => {
    for (const b of BLOCKS) for (const f of b.fields.filter((x) => x.qc === 'in_process' && !limitSetting(x, b.calcs))) expect(labAsked(b, f.name, {})).toBe(true);
  });
});
