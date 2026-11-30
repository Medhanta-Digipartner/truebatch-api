import type { Block } from './format.js';

// Micronise in a jet mill (loop round 2, 1 Dec 2026: the sieve step asked "Screen size" and "Screen intact" for a jet
// mill, which has no screen). A jet mill grinds by gas pressure and its product is caught in a collector filter: the
// grinding pressure and the feed rate against the master's limits (C1), the filter checked intact before and after (C4).
export const micronise: Block = {
  id: 'micronise', version: 1, name: 'Micronise (jet mill)', checker: true,
  instruction: 'Check the collector filter, micronise the material at the grinding pressure and feed rate of the master, and check the filter again.',
  fields: [
    { name: 'machine', label: 'Jet mill', kind: 'machine', types: ['microni', 'jet mill'] },
    { name: 'pressure', label: 'Grinding gas pressure', kind: 'number', unit: 'bar' },
    { name: 'feedRate', label: 'Feed rate', kind: 'number', unit: 'kg/h' },
    { name: 'filterBefore', label: 'Collector filter intact before use', kind: 'yes-no' },
    { name: 'filterAfter', label: 'Collector filter intact after use', kind: 'yes-no' },
  ],
  settings: [
    { name: 'pressureLimit', label: 'Grinding gas pressure limits', kind: 'limit' },
    { name: 'feedRateLimit', label: 'Feed rate limits', kind: 'limit', optional: true },
  ],
  calcs: [
    { name: 'pressureCheck', label: 'Grinding gas pressure', template: 'C1', args: { value: '$pressure', limit: '$pressureLimit' } },
    { name: 'feedRateCheck', label: 'Feed rate', template: 'C1', args: { value: '$feedRate', limit: '$feedRateLimit?' } },
    { name: 'integrity', label: 'Collector filter integrity', template: 'C4', args: { question: 'Collector filter intact before and after use', answers: ['$filterBefore', '$filterAfter'], expected: ['yes'] } },
  ],
};
