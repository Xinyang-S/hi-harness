import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModelUsageGroup, ModelUsageQuery, ModelUsageReport } from '@hi-harness/contracts';
import { emptyUsageTotals, sumUsageTotals } from '@hi-harness/model-usage/totals';
import {
  compareTotals,
  periodIsOpen,
  previousUsageQuery,
  usageChanges,
} from './usage-comparison.js';

const range: ModelUsageQuery = {
  startDate: '2024-03-01',
  endDate: '2024-03-07',
  utcOffsetMinutes: 345,
  source: 'background',
};
const totals = (input: number, output = 0) => ({
  ...emptyUsageTotals(),
  calls: 1,
  usageCalls: 1,
  inputTokens: input,
  outputTokens: output,
  totalTokens: input + output,
});
const group = (input: number, options: Partial<ModelUsageGroup> = {}): ModelUsageGroup => ({
  title: 'Design notes',
  sessionId: 's1',
  stage: 'side_chat',
  scenario: 'side_chat',
  provider: 'one',
  model: 'large',
  totals: totals(input),
  ...options,
});
const report = (groups: ModelUsageGroup[]): ModelUsageReport => ({
  query: range,
  days: [],
  scenarios: [],
  groups,
  totals: sumUsageTotals(groups.map((g) => g.totals)),
});

test('previous reports use the same inclusive calendar span, source and offset across leap and year boundaries', () => {
  assert.deepEqual(previousUsageQuery(range), {
    ...range,
    startDate: '2024-02-23',
    endDate: '2024-02-29',
  });
  const single = { startDate: '2026-01-01', endDate: '2026-01-01', utcOffsetMinutes: -480 };
  assert.deepEqual(previousUsageQuery(single), {
    ...single,
    startDate: '2025-12-31',
    endDate: '2025-12-31',
  });
  const year = { ...range, startDate: '2024-01-01', endDate: '2024-12-31' };
  assert.deepEqual(previousUsageQuery(year), {
    ...range,
    startDate: '2022-12-31',
    endDate: '2023-12-31',
  });
  assert.equal(previousUsageQuery({ ...year, endDate: '2025-01-01' }), undefined);
  assert.equal(
    previousUsageQuery({ ...year, startDate: '0000-01-01', endDate: '0000-01-01' }),
    undefined,
  );
});

test('the open-period notice expires at midnight under the report offset', () => {
  assert.equal(periodIsOpen(range, Date.parse('2024-03-07T18:14:59.999Z')), true);
  assert.equal(periodIsOpen(range, Date.parse('2024-03-07T18:15:00.000Z')), false);
});

test('an observed zero is a valid baseline for absolute change only', () => {
  const first = compareTotals(totals(6, 2), totals(0), 'totalTokens');
  assert.equal(first.delta, 8);
  assert.equal(first.relative, null);
  const last = compareTotals(totals(0), totals(6, 2), 'totalTokens');
  assert.equal(last.delta, -8);
  assert.equal(last.relative, -1);
  assert.equal(compareTotals(totals(0, 8), totals(10, 4), 'outputTokens').relative, 1);
  assert.equal(compareTotals(totals(0, 8), totals(10, 4), 'inputTokens').delta, -10);
});

test('missing records and incomplete receipts retain known counts without an invented delta', () => {
  const partial = { ...totals(10), calls: 2 };
  const result = compareTotals(partial, totals(3), 'totalTokens');
  assert.equal(result.current?.value, 10);
  assert.equal(result.current?.partial, true);
  assert.equal(result.delta, null);
  assert.equal(result.relative, null);
  assert.equal(compareTotals(partial, totals(3), 'calls').delta, 1);
  assert.equal(compareTotals(totals(10), emptyUsageTotals(), 'totalTokens').previous, undefined);
  assert.equal(compareTotals(undefined, totals(10), 'totalTokens').delta, null);
  assert.equal(
    compareTotals({ ...emptyUsageTotals(), calls: 1 }, totals(10), 'totalTokens').current?.value,
    null,
  );
});

test('a renamed session keeps its identity across model switches, without merging scenarios or providers', () => {
  const current = report([
    group(9, { title: 'Current name' }),
    group(6, { provider: 'two', model: 'large' }),
    group(2, { scenario: 'main_chat', stage: 'main_chat' }),
  ]);
  const previous = report([group(4, { title: 'Former name', model: 'small' })]);
  const sessions = usageChanges(current, previous, 'session', 'totalTokens');
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0]!.group.title, 'Current name');
  assert.equal(sessions[0]!.delta, 11);
  assert.equal(sessions[1]!.previous, undefined);
  const models = usageChanges(current, previous, 'model', 'totalTokens');
  assert.equal(models.length, 3);
  assert.equal(models[0]!.current?.value, 11);
  assert.equal(models[1]!.current?.value, 6);
  assert.equal(models[2]!.previous?.value, 4);
});

test('purpose comparisons rank absolute changes before one-sided observations', () => {
  const main = { scenario: 'main_chat', stage: 'main_chat' } as const;
  const current = report([
    group(1),
    group(50, main),
    group(200, { scenario: 'memory_graph', stage: 'memory_graph' }),
  ]);
  const previous = report([group(100), group(25, main)]);
  const rows = usageChanges(current, previous, 'scenario', 'totalTokens');
  assert.deepEqual(
    rows.map((row) => row.delta),
    [-99, 25, null],
  );
  assert.equal(rows[2]!.current?.value, 200);
});

test('an unreported observation in another stage prevents an apparent token decrease', () => {
  const old = report([group(15)]);
  const selected = report([
    group(10),
    group(0, { stage: 'subagent', totals: { ...emptyUsageTotals(), calls: 1 } }),
  ]);
  const rows = usageChanges(selected, old, 'session', 'totalTokens');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.current?.value, 10);
  assert.equal(rows[0]!.current?.reported, 1);
  assert.equal(rows[0]!.current?.records, 2);
  assert.equal(rows[0]!.delta, null);
  assert.equal(usageChanges(selected, old, 'session', 'calls')[0]!.delta, 1);
  assert.deepEqual(usageChanges(report([]), report([]), 'model', 'calls'), []);
});
