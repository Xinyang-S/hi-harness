import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoalMetricPage } from '@hi-harness/contracts';
import { appendMetrics, maxMetricPages, metricLabels, metricSeries } from './metric-history.js';

const field = (value: string, label = 'Speed') => ({
  label,
  value,
  target: 'Goal',
  note: 'Source',
});
const card = { title: 'Readiness', metrics: [field('75 ms')] };
const anchor = { updateId: 'anchor', goalId: 'goal', taskId: 'task', card };
const report = (seq: number, value: string) => ({
  updateId: 'report-' + seq,
  seq,
  title: 'Report',
  publishedAt: '2026-01-01T10:00:00.000Z',
  metrics: [field(value)],
});
function page(reports: GoalMetricPage['reports']): GoalMetricPage {
  return {
    updateId: anchor.updateId,
    goalId: anchor.goalId,
    taskId: anchor.taskId,
    cardTitle: card.title,
    reports,
    examined: reports.length,
  };
}
const series = (...values: string[]) =>
  metricSeries(
    appendMetrics(anchor, undefined, page(values.map((v, i) => report(i + 1, v)))),
    'Speed',
  );

test('exact decimal differences use the full series and preserve units and signs', () => {
  const percent = series('88.1%', '92 %', '88.2%');
  assert.equal(percent.chart?.delta, '+0.1');
  assert.equal(percent.chart?.unit, '%');
  assert.equal(percent.chart?.bars[1]?.width, 100);
  assert.equal(series('0.000001 ms', '0ms').chart?.delta, '-0.000001');
  assert.equal(series('0', '0').chart?.delta, '0');
  assert.equal(series('0', '0').chart?.bars[0]?.width, 0);
  assert.equal(series('999999999999.999999', '999999999999.999998').chart?.delta, '-0.000001');
  const signed = series('-25', '75');
  assert.equal(signed.chart?.zero, 25);
  assert.deepEqual(signed.chart?.bars, [
    { start: 25, width: 75 },
    { start: 0, width: 25 },
  ]);
});

test('one point, text, unsupported syntax or mixed units fall back to original values', () => {
  for (const values of [
    [],
    ['10'],
    ['20', '30%'],
    ['5 s', '6 ms'],
    ['deferred', 'ready'],
    ['1,000', '2,000'],
    ['1e3', '0'],
    ['1.0000005', '1.2'],
  ]) {
    const result = series(...values);
    assert.equal(result.chart, undefined);
    assert.deepEqual(
      result.rows.map((r) => r.metric.value),
      values.slice().reverse(),
    );
  }
});

test('timeline suppresses duplicate metric labels, orders ties by sequence and de-duplicates pages', () => {
  const duplicates = [field('1'), field('2'), field('3', 'Rate')];
  assert.deepEqual(metricLabels({ title: 'Report', metrics: duplicates }), ['Rate']);
  const a = report(1, '4'),
    b = report(2, '6'),
    c = report(3, '8');
  const first = appendMetrics(anchor, undefined, {
    ...page([{ ...c, metrics: duplicates }, a]),
    nextCursor: 'abc',
  });
  const second = appendMetrics(anchor, first, page([a, b]));
  assert.equal(second.reports.length, 3);
  assert.deepEqual(
    metricSeries(second, 'Speed').rows.map((r) => r.metric.value),
    ['6', '4'],
  );
  assert.equal(metricSeries(second, 'Speed').chart?.delta, '+2');
});

test('pagination rejects scope changes, looping cursors, invalid entries and oversized pages', () => {
  const initial = page([report(1, '10')]);
  const history = appendMetrics(anchor, undefined, { ...initial, nextCursor: 'abc' });
  const bad: Partial<GoalMetricPage>[] = [
    { cardTitle: 'Other' },
    { taskId: 'other' },
    { goalId: 'other' },
    { updateId: 'other' },
    { examined: 0 },
    { examined: 31 },
    { nextCursor: 'abc' },
    { nextCursor: 'bad/id' },
    { reports: [{ ...report(2, '5'), publishedAt: 'invalid' }] },
  ];
  for (const patch of bad)
    assert.throws(() => appendMetrics(anchor, history, { ...initial, ...patch }));
  assert.throws(() => appendMetrics(anchor, { ...history, pages: maxMetricPages }, initial));
});
