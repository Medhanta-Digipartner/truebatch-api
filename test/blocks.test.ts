import { describe, expect, it } from 'vitest';
import { findBlock } from '../shared/blocks/index.js';
import { blockProblems } from '../shared/blocks/format.js';
import { doneProblems, evaluate, materialUses, openSteps, parseKey, type StepEvent, type Value } from '../shared/engine/index.js';
import { readValue } from '../shared/engine/values.js';
import { masterChecks } from '../shared/master/checks.js';
import { batchRecordDoc, type RecordInput } from '../server/batch-record.js';
import type { MasterDoc } from '../shared/master/schema.js';
import { at, ev, small, unplaced } from './engine-fixture.js';
import { LIBRARY } from '../web/src/designer/model.js';
// The problems, without the rooms a stage must name (TA-11): the fixtures name none.
const checks = (d: Parameters<typeof masterChecks>[0]) => unplaced(masterChecks(d));

// The API block library: each block is a description that the format accepts and that a small master can use without
// a master-check problem; the engine runs them like any other block.

const pct = (low: string, high: string) => ({ low, high, unit: '%' });
const yieldStep = { key: 'yield', block: { id: 'stage-yield', version: 1 }, checker: true, settings: { theoretical: '100.0 kg', yieldLimit: pct('97.0', '100.5') } };
const reaction = { temperatureLimit: { low: '75', high: '85', unit: '°C' }, ipcUnit: '%', ipcLimit: { high: '1.0', unit: '%' } };

// Each block with the settings a small master gives it (and its step options).
const NEW: [string, Record<string, unknown>, object?][] = [
  ['weigh', { target: { formula: 'x' }, tolerance: '0.5' }],
  ['charge', { material: { formula: 'x' } }],
  ['mix', {}],
  ['react', reaction, { everyMinutes: 60, flow: { kind: 'repeat-until', maxRounds: 10 } }],
  ['charge-liquid', { target: { formula: 'x' }, unit: 'kg', tolerance: '1.0' }],
  ['separate', { keptLayer: 'lower' }, { minMinutes: 30 }],
  ['distil', { temperatureLimit: { low: '40', high: '60', unit: '°C' }, volumeLimit: { high: '200', unit: 'L' } }, { everyMinutes: 30, flow: { kind: 'repeat-until', maxRounds: 40 } }],
  ['distil-dry', { temperatureLimit: { low: '40', high: '60', unit: '°C' } }, { everyMinutes: 30, flow: { kind: 'repeat-until', maxRounds: 40 } }],
  ['filter-keep', {}],
  ['column', { eluent: { formula: 'x' }, resultUnit: '%', resultLimit: { low: '95', unit: '%' } }, { flow: { kind: 'repeat-until', maxRounds: 50 } }],
  ['isolate', { washTarget: '50 L', tolerance: '5', washSolvent: { formula: 'x' } }, { flow: { kind: 'repeat-until', maxRounds: 20 } }],
  ['dry', { lodLimit: { high: '0.5', unit: '%' } }, { flow: { kind: 'repeat-until', maxRounds: 10 } }],
  ['sieve', {}],
  ['micronise', { pressureLimit: { low: '6.0', high: '8.0', unit: 'bar' } }],
  ['sub-batch-combine', { accountabilityLimit: pct('99.0', '100.5') }],
  ['sieve-analysis', { sieve1: '850 µm', sieve2: '425 µm', sieve3: '250 µm', sieve4: '180 µm', sieve5: '150 µm', finesBelow: '150 µm', finesLimit: { high: '20.0', unit: '%' } }],
  ['qa-sample', { sampleLimit: { low: '50', high: '60', unit: 'g' } }, { flow: { kind: 'qa-hold' } }],
  ['container-issue', { material: { formula: 'x' }, expected: '4 units' }],
  ['pack-material-issue', { material: { formula: 'x' }, unit: 'units' }],
  ['container-fill', { nominal: '25.0 kg', tolerance: '0.5' }, { flow: { kind: 'repeat-until', maxRounds: 50 } }],
  ['container-fill-last', { nominal: '25.0 kg', minimumPercent: { low: '20', unit: '%' } }, { flow: { kind: 'qa-hold' } }],
  ['container-return', { material: { formula: 'x' } }],
  ['printed-reconciliation', { material: { formula: 'x' }, unit: 'units', issued: '100 units' }],
  ['destruction', {}],
];
const using = (id: string, settings: object, options: object = {}): MasterDoc => {
  const b = findBlock({ id, version: 1 })!;
  const step = { key: id, block: { id, version: 1 }, checker: b.checker, settings, ...options };
  return small([{ role: 'Production operator', steps: b.gmp === 'yield' ? [step] : [step, yieldStep] }]);
};

describe('the API blocks', () => {
  it.each(NEW)('the %s block is a valid description, and a small master using it passes the master check', (id, settings, options) => {
    expect(blockProblems(findBlock({ id, version: 1 })!)).toEqual([]);
    // A packing step alone is not a Pack and label stage (TA-26, tested in master-checks.test.ts); the fixture's line x is
    // in kg, so a step counting it in units is TB-P4 (tested in not-batch.test.ts).
    expect(checks(using(id, settings, options)).filter((p) => p.rule !== 'TA-26' && p.rule !== 'TB-P4').map((p) => `${p.path}: ${p.message}`)).toEqual([]);
  });

  it('loop round 5 (TA260017 took "1.0 mm" on "Delump through the 2 mm screen"): Sieve or mill version 2 has the master set the screen size and the floor confirm it; a different screen fails the check', () => {
    const v2 = findBlock({ id: 'sieve', version: 2 })!;
    expect(blockProblems(v2)).toEqual([]);
    // A new master step takes version 2 (the designer's library lists the latest only); version 1 stays for old masters.
    expect(LIBRARY.filter((b) => b.id === 'sieve').map((b) => b.version)).toEqual([2]);
    expect(findBlock({ id: 'sieve', version: 1 })!.fields.map((f) => f.name)).toContain('screen');
    expect(v2.fields.some((f) => f.name === 'screen')).toBe(false);
    const step = (settings: object) => small([{ role: 'Production operator', steps: [{ key: 'sieve', block: { id: 'sieve', version: 2 }, checker: true, settings }, yieldStep] }]);
    expect(checks(step({})).map((p) => p.message)).toContain('Screen size (aperture or mesh) is not set');
    const doc = step({ screen: '2.0 mm' });
    expect(checks(doc).map((p) => p.message)).toEqual([]);
    const k = { stage: 0, sub: 1, step: 0, round: 1 };
    const yes = { screenOk: 'yes', intactBefore: 'yes', intactAfter: 'yes' };
    expect(evaluate(doc, [], k, yes).screenCheck).toMatchObject({ ok: true, check: { pass: true } });
    const other = evaluate(doc, [], k, { ...yes, screenOk: 'no' });
    expect(other.screenCheck).toMatchObject({ ok: true, check: { pass: false, shown: 'Screen fitted is the size shown: no: FAIL' } });
  });

  it('an overage may be set on any line (T16): 100 kg with 10 % is 110 kg', () => {
    const doc = using('weigh', { target: { formula: 'x', adjusted: true }, tolerance: '0.5' });
    doc.formula[0]!.adjust = { overage: { percent: '10' } };
    expect(evaluate(doc, [], { stage: 0, sub: 1, step: 0, round: 1 }, {}).target).toMatchObject({ ok: true, value: '110', unit: 'kg' });
    expect(checks(doc).map((p) => p.message)).toEqual([]);
  });
});

/** Records a step's values (results from the engine) and signs it done, checked by a second person when it needs it. */
function walk(doc: MasterDoc, events: StepEvent[], key: string, values: Record<string, Value>): StepEvent[] {
  const k = parseKey(key)!;
  const uses: number[] = [];
  const results = evaluate(doc, events, k, values, uses);
  const recorded = [...events, ev('started', key), ev('value', key, { payload: { values, results, uses } })];
  const view = openSteps(doc, recorded, at(10_000)).steps.find((s) => s.id === key)!;
  expect(doneProblems(doc, view, at(10_000)), key).toEqual([]);
  const done = [...recorded, ev('done', key)];
  return doc.stages[k.stage]!.steps[k.step]!.checker ? [...done, ev('checked', key, { person: 2 })] : done;
}
const kg = (value: string) => ({ value, unit: 'kg' });
const n = (value: string, unit: string, count: number) => Array.from({ length: count }, () => ({ value, unit }));

describe('the engine runs the new blocks like any other', () => {
  const state = (doc: MasterDoc, events: StepEvent[], id: string) => openSteps(doc, events, at(10_000)).steps.find((x) => x.id === id)?.state ?? 'absent';

  it('TA-14 a reaction goes on in rounds until the IPC is within its end point: "not complete, continue" is no deviation', () => {
    const doc = using('react', reaction, NEW[3]![2]);
    const round = (ipc: string) => ({ machine: { itemId: 'r1', code: 'RCT-01', name: 'Reactor', version: 1, type: 'reactor', room: 'RM-1', area: 'Area' },
      temperature: { value: '80', unit: '°C' }, ipcMethod: 'HPLC', ipcResult: { value: ipc, unit: '%' }, ipcReport: 'IPC-1' });
    const r1 = walk(doc, [], '0.1.0.1', round('3.2'));
    expect(openSteps(doc, r1, at(10_000)).steps.find((x) => x.id === '0.1.0.1')!.results.ipcCheck).toMatchObject({ ok: true, check: { pass: false } });
    expect(state(doc, r1, '0.1.1.1')).toBe('waiting');
    const r2 = walk(doc, r1, '0.1.0.2', round('0.8'));
    expect(state(doc, r2, '0.1.0.3')).toBe('absent');
    expect(state(doc, r2, '0.1.1.1')).toBe('open');
  });

  it('TA-14 a TLC end point: the master makes "End point seen" the stop check', () => {
    const doc = using('react', { temperatureLimit: reaction.temperatureLimit }, { everyMinutes: 60, flow: { kind: 'repeat-until', maxRounds: 10, stop: 'endPoint' } });
    expect(checks(doc).map((p) => p.message)).toEqual([]);
    const base = { machine: { itemId: 'r1', code: 'RCT-01', name: 'Reactor', version: 1, type: 'reactor', room: 'RM-1', area: 'Area' }, temperature: { value: '80', unit: '°C' }, ipcMethod: 'TLC' };
    const r1 = walk(doc, [], '0.1.0.1', { ...base, endPointSeen: 'no' });
    expect(state(doc, r1, '0.1.1.1')).toBe('waiting');
    const r2 = walk(doc, r1, '0.1.0.2', { ...base, endPointSeen: 'yes' });
    expect(state(doc, r2, '0.1.1.1')).toBe('open');
  });

  it('TA-26 containers filled in rounds until the last: the net of each within ± tolerance of the nominal fill', () => {
    const doc = using('container-fill', { nominal: '25.0 kg', tolerance: '0.5' }, { flow: { kind: 'repeat-until', maxRounds: 50 } });
    const bal = { itemId: 'b', code: 'BAL-01', name: 'Balance', version: 1, type: 'balance', room: 'RM-1', area: 'Area' };
    const drum = (gross: string, last: string) => ({ balance: bal, tare: { value: '2.10', unit: 'kg' }, gross: { value: gross, unit: 'kg' }, seal: 'S-1', labelChecked: 'yes', lastContainer: last });
    const r1 = walk(doc, [], '0.1.0.1', drum('27.10', 'no'));
    expect(openSteps(doc, r1, at(10_000)).steps.find((x) => x.id === '0.1.0.1')!.results.net).toMatchObject({ ok: true, value: '25' });
    expect(state(doc, r1, '0.1.0.2')).toBe('open');
    const r2 = walk(doc, r1, '0.1.0.2', drum('27.05', 'yes'));
    // The running total over the drums: 25.00 + 24.95 kg.
    expect(openSteps(doc, r2, at(10_000)).steps.find((x) => x.id === '0.1.0.2')!.results.totalNet).toMatchObject({ ok: true, value: '49.95', unit: 'kg' });
    expect(state(doc, r2, '0.1.0.3')).toBe('absent');
    expect(state(doc, r2, '0.1.1.1')).toBe('open');
  });

  it('TA-26 containers issued count as used less what was counted back at the end (material_use_v1)', () => {
    const doc = small([{ role: 'Packing operator', steps: [
      { key: 'issue', block: { id: 'container-issue', version: 1 }, checker: true, settings: { material: { formula: 'x' }, expected: '4 units' } },
      { key: 'back', block: { id: 'container-return', version: 1 }, checker: true, settings: { material: { formula: 'x' } } }, yieldStep] }]);
    const e1 = walk(doc, [], '0.1.0.1', { lot: 'DRUM-1', issued: { value: '5', unit: 'units' } });
    expect(materialUses(doc, openSteps(doc, e1, at(10_000)).steps).map((u) => u.quantity)).toEqual([{ value: '5', unit: 'units' }]);
    const e2 = walk(doc, e1, '0.1.1.1', { returned: { value: '1', unit: 'units' } });
    expect(materialUses(doc, openSteps(doc, e2, at(10_000)).steps).map((u) => u.quantity)).toEqual([{ value: '4', unit: 'units' }]);
  });
});

describe('an isolation load\'s wash is a use of its lot (end-to-end run 30 Nov 2026)', () => {
  it('each load signed with a wash lot and quantity counts as used of that lot, as material_use_v1 publishes it; a load without its wash lot does not', () => {
    const doc = using('isolate', { washTarget: '10 L', tolerance: '10' }, { flow: { kind: 'repeat-until', maxRounds: 10 } });
    const load = (last: string, wash?: object) => ({ machine: { itemId: 'c', code: 'CFG-01', name: 'Centrifuge', version: 1, type: 'centrifuge', room: 'RM-1', area: 'Area' },
      clothChecked: 'yes', gross: { value: '20', unit: 'kg' }, tare: { value: '1', unit: 'kg' }, liquorTo: 'waste', lastLoad: last, ...wash });
    const e1 = walk(doc, [], '0.1.0.1', load('no', { lot: 'PW-1', wash: { value: '10', unit: 'L' } }));
    const e2 = walk(doc, e1, '0.1.0.2', load('no', { wash: { value: '10', unit: 'L' } }));
    const e3 = walk(doc, e2, '0.1.0.3', load('yes', { lot: 'PW-1', wash: { value: '9.5', unit: 'L' } }));
    expect(materialUses(doc, openSteps(doc, e3, at(10_000)).steps).map((u) => [u.lot, u.quantity])).toEqual([['PW-1', { value: '10', unit: 'L' }], ['PW-1', { value: '9.5', unit: 'L' }]]);
  });
});

describe('a column portion\'s eluent is a use of its lot (fix 1 Dec 2026, as the isolation wash)', () => {
  it('each portion signed with its eluent lot and volume counts as used of that lot, as material_use_v1 publishes it', () => {
    const doc = using('column', { eluent: { formula: 'x' }, resultUnit: '%', resultLimit: { low: '95', unit: '%' } }, { flow: { kind: 'repeat-until', maxRounds: 50 } });
    const portion = (lot: string, volume: string, result: string, pooled: string, last: string) => ({
      machine: { itemId: 'c', code: 'COL-01', name: 'Column', version: 1, type: 'column', room: 'RM-1', area: 'Area' }, lot, volume: { value: volume, unit: 'L' },
      result: { value: result, unit: '%' }, pooled, lastPortion: last });
    const e1 = walk(doc, [], '0.1.0.1', portion('EL-1', '20', '96', 'pooled', 'no'));
    const e2 = walk(doc, e1, '0.1.0.2', portion('EL-1', '25', '98', 'pooled', 'no'));
    const e3 = walk(doc, e2, '0.1.0.3', { ...portion('EL-2', '15.5', '97', 'pooled', 'yes'), columnAfter: 'regeneration' });
    expect(materialUses(doc, openSteps(doc, e3, at(10_000)).steps).map((u) => [u.lot, u.quantity])).toEqual([
      ['EL-1', { value: '20', unit: 'L' }], ['EL-1', { value: '25', unit: 'L' }], ['EL-2', { value: '15.5', unit: 'L' }]]);
  });
});

describe('the part-filled last container (owner, 19 Nov 2026)', () => {
  const net = (doc: MasterDoc, gross: string) => evaluate(doc, [], { stage: 0, sub: 1, step: 0, round: 1 }, { tare: { value: '2.00', unit: 'kg' }, gross: { value: gross, unit: 'kg' }, labelChecked: 'yes' });
  it('is checked against its minimum in kg, not the nominal fill: 11.60 kg passes a 5.0 kg minimum, 4.00 kg fails it', () => {
    const doc = using('container-fill-last', { nominal: '25.0 kg', minimumFill: { low: '5.0', unit: 'kg' } }, { flow: { kind: 'qa-hold' } });
    expect(net(doc, '13.60').netCheck).toMatchObject({ ok: true, check: { pass: true } });
    expect(net(doc, '6.00').netCheck).toMatchObject({ ok: true, check: { pass: false } });
    expect(net(doc, '13.60').fillPercent).toMatchObject({ ok: true, value: '46.4', unit: '%' });
    expect(net(doc, '13.60').fillPercent).not.toHaveProperty('check');
  });
  it('or in % of the nominal fill: 46.4 % passes a 20 % minimum, 16 % fails it; the kg check is left out', () => {
    const doc = using('container-fill-last', { nominal: '25.0 kg', minimumPercent: { low: '20', unit: '%' } }, { flow: { kind: 'qa-hold' } });
    expect(net(doc, '13.60').fillPercent).toMatchObject({ check: { pass: true } });
    expect(net(doc, '6.00').fillPercent).toMatchObject({ check: { pass: false } });
    expect(net(doc, '13.60').netCheck).toBeUndefined();
  });
  it('starts as a QA hold, so QA checks the container and releases it on the step', () => {
    expect(findBlock({ id: 'container-fill-last', version: 1 })!.qaHold).toBe(true);
  });
});

describe('loop round 1 (30 Nov 2026): the wash material, labels issued and solvent sent to recovery', () => {
  const cfg = { itemId: 'c', code: 'CFG-01', name: 'Centrifuge', version: 1, type: 'centrifuge', room: 'RM-1', area: 'Area' };
  const load = (o: Record<string, Value>) => ({ machine: cfg, clothChecked: 'yes', gross: kg('20'), tare: kg('1'), liquorTo: 'waste', lastLoad: 'yes', ...o });
  const text = (c: unknown): string => {
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map(text).join('');
    if (!c || typeof c !== 'object') return '';
    const o = c as { text?: unknown; stack?: unknown[]; table?: { body: unknown[][] } };
    if (o.stack) return o.stack.map(text).join('\n');
    if (o.table) return o.table.body.map((r) => r.map((x) => text(x).trim()).join(' | ')).join('\n');
    return text(o.text);
  };
  const record = (doc: MasterDoc, events: StepEvent[]) => text(batchRecordDoc({ doc, events: events.map((e) => ({ ...e, personName: 'Op' })), batchEvents: [], now: at(10_000),
    batch: { id: 1, batchNo: 'TA-1', masterVersionId: 1, issuedBy: 1, issuedAt: at(0) }, versionNo: 1, issuedByName: 'Op', signatures: [] } as RecordInput, 'VIEWER').content);

  it('a wash per load typed needs the wash solvent (formula line); the wash is then a use of that line, listed under it in the record', () => {
    const typed = using('isolate', { washTarget: '10 L', tolerance: '10' }, { flow: { kind: 'repeat-until', maxRounds: 10 } });
    expect(checks(typed).map((p) => `${p.path}: ${p.message}`)).toEqual(['stages[0].steps[0].settings.washSolvent: The wash per load is set: choose the wash solvent (formula line), so the wash is taken from a lot of that material']);
    const doc = using('isolate', { washTarget: '10 L', tolerance: '10', washSolvent: { formula: 'x' } }, { flow: { kind: 'repeat-until', maxRounds: 10 } });
    expect(checks(doc)).toEqual([]);
    const e = walk(doc, [], '0.1.0.1', load({ lot: 'PW-1', wash: { value: '10', unit: 'L' } }));
    expect(record(doc, e)).toContain('Lot PW-1: 10 L · 1.1 Isolate in loads: M');
  });

  it('labels issued are listed with their count, not as "not weighed yet"', () => {
    const doc = using('pack-material-issue', { material: { formula: 'x' }, unit: 'units' });
    const e = walk(doc, [], '0.1.0.1', { lot: 'L-1', issued: { value: '4', unit: 'units' }, matches: 'yes' });
    const r = record(doc, e);
    expect(r).toContain('Lot L-1: 4 units · 1.1 Issue M (M)');
    expect(r).not.toContain('not weighed yet');
  });

  it('a step sends its solvent to recovery only when the formula line names its recovered material; the record says containers', () => {
    const doc = using('isolate', { washTarget: '10 L', tolerance: '10', washSolvent: { formula: 'x' }, solvent: { formula: 'x' } }, { flow: { kind: 'repeat-until', maxRounds: 10 } });
    expect(checks(doc).map((p) => `${p.path}: ${p.message}`)).toEqual(['stages[0].steps[0].settings.solvent: M goes to solvent recovery from this step: give its recovered material (Formula, Recovered material of M), so what is sent to recovery becomes a lot in MMS']);
    // A master without a solvent recovered: sending the mother liquor to recovery needs a deviation note first.
    const none = using('isolate', { washTarget: '10 L', tolerance: '10', washSolvent: { formula: 'x' } }, { flow: { kind: 'repeat-until', maxRounds: 10 } });
    const values = load({ liquorTo: 'solvent recovery', toRecovery: { value: '75', unit: 'L' }, recoveryContainers: { value: '1', unit: 'units' } });
    const recorded = [ev('started', '0.1.0.1'), ev('value', '0.1.0.1', { payload: { values, results: evaluate(none, [], parseKey('0.1.0.1')!, values) } })];
    const view = (es: StepEvent[]) => openSteps(none, es, at(10_000)).steps.find((s) => s.id === '0.1.0.1')!;
    expect(doneProblems(none, view(recorded), at(10_000))).toEqual(['The master names no recovered solvent for this step, so what goes to solvent recovery becomes no lot in MMS. Add a deviation note first.']);
    expect(doneProblems(none, view([...recorded, ev('note', '0.1.0.1', { payload: { text: 'Sent to recovery; no recovered material in the master.' } })]), at(10_000))).toEqual([]);
    // With the recovered material it may go; the record counts the containers as containers.
    doc.formula[0]!.recovered = { materialItemId: 'mr', code: 'M-R', name: 'M, recovered' };
    expect(checks(doc)).toEqual([]);
    const e = walk(doc, [], '0.1.0.1', values);
    expect(record(doc, e)).toContain('Containers sent to solvent recovery: 1 container');
    // Loop round 2 (1 Dec 2026): the record names the lot the solvent becomes (output_lot_v1's TA-1-R1) and lists the output lots.
    expect(record(doc, e)).toContain('Mother liquor sent to solvent recovery: 75 L · lot TA-1-R1 (M-R · M, recovered)');
    expect(record(doc, e)).toMatch(/Output lots[\s\S]*TA-1 \| API \|[\s\S]*TA-1-R1 \| recovered solvent \| M-R · M, recovered \| 75 L in 1 container · 1\.1 /);
  });

  it('loop round 2 (1 Dec 2026): a count reads one word in its formula row (master data\'s nos), planned and used', () => {
    const doc = using('pack-material-issue', { material: { formula: 'x' }, unit: 'units' });
    doc.formula[0]!.quantity = '4';
    doc.formula[0]!.unit = 'units';
    const e = walk(doc, [], '0.1.0.1', { lot: 'L-1', issued: { value: '4', unit: 'units' }, matches: 'yes' });
    const r = text(batchRecordDoc({ doc, events: e.map((x) => ({ ...x, personName: 'Op' })), batchEvents: [], now: at(10_000), units: new Map([[doc.formula[0]!.materialItemId, 'nos']]),
      batch: { id: 1, batchNo: 'TA-1', masterVersionId: 1, issuedBy: 1, issuedAt: at(0) }, versionNo: 1, issuedByName: 'Op', signatures: [] } as RecordInput, 'VIEWER').content);
    const row = r.split('\n').find((l) => l.includes('Lot L-1:'))!;
    expect(row).toContain('4 nos');
    expect(row).not.toMatch(/\bunits\b/);
  });
});
