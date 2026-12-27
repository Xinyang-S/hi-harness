import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyUsageTotals, sumUsageTotals } from '@hi-harness/model-usage/totals';
import { emptyRates, estimate, formatAmount, splitTokens } from './usage-rates.js';

const observed = {
  ...emptyUsageTotals(),
  calls: 1,
  usageCalls: 1,
  inputTokens: 1_000_000,
  outputTokens: 200_000,
  totalTokens: 1_200_000,
  cachedInputTokens: 250_000,
  cacheWriteTokens: 100_000,
  reasoningOutputTokens: 60_000,
};
const prices = { input: '2', reads: '0.40', writes: '2.5', output: '10' };

test('prices use disjoint token categories including cache writes and reasoning', () => {
  const split = splitTokens(observed)!;
  assert.deepEqual(split, { input: 650_000, reads: 250_000, writes: 100_000, output: 200_000 });
  const a = estimate(split, prices);
  assert.deepEqual(a.invalid, []);
  assert.equal(formatAmount(a.total!, 'en'), '3.65');
  assert.equal(formatAmount(a.amounts!.output, 'zh-CN'), '2');
  const b = estimate(split, { ...prices, reads: '.2' });
  assert.equal(formatAmount(b.total! - a.total!, 'en'), '−0.05');
});
test('blank cache rates use the input price and zero explicitly waives them', () => {
  const split = splitTokens(observed)!;
  const rates = { ...emptyRates, input: '2', output: '0' };
  assert.equal(formatAmount(estimate(split, rates).total!, 'en'), '2');
  assert.equal(
    formatAmount(estimate(split, { ...rates, reads: '0', writes: '0' }).total!, 'en'),
    '1.3',
  );
  assert.equal(estimate(split, emptyRates).total, undefined);
  assert.equal(estimate(split, { ...rates, input: '0' }).total, 0n);
});
test('missing, overlapping and unsafe counts cannot produce a zero estimate', () => {
  assert.equal(splitTokens(emptyUsageTotals()), undefined);
  for (const patch of [
    { usageCalls: 0 },
    { outputTokens: null },
    { inputTokens: null },
    { cacheWriteTokens: 750001 },
    { cachedInputTokens: -1 },
    { inputTokens: 1e17 },
    { outputTokens: 0.5 },
  ]) {
    assert.equal(splitTokens({ ...observed, ...patch }), undefined);
  }
  const partial = sumUsageTotals([
    observed,
    { ...emptyUsageTotals(), calls: 2 },
    { ...observed, cachedInputTokens: null, cacheWriteTokens: null },
  ]);
  assert.equal(partial.calls - partial.usageCalls, 2);
  assert.equal(splitTokens(partial)?.input, 1_650_000);
  assert.equal(
    splitTokens({ ...observed, inputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 })?.input,
    0,
  );
});
test('reject malformed or excessive prices and keep small differences exact', () => {
  const split = { input: 1, output: 0, reads: 0, writes: 0 };
  for (const price of [
    '1e-2',
    '1.0000001',
    '-3',
    '0,50',
    'Infinity',
    '1000000000',
    '.',
    '3.1.4',
    '1 2',
  ]) {
    const actual = estimate(split, { ...prices, reads: price });
    assert.equal(actual.total, undefined);
    assert.deepEqual(actual.invalid, ['reads']);
  }
  const one = estimate(split, { ...prices, input: '0.000001' });
  assert.equal(formatAmount(one.total!, 'en'), '0.000000000001');
  const high = { ...split, input: Number.MAX_SAFE_INTEGER };
  const a = estimate(high, { ...prices, input: '999999999.999999' });
  const b = estimate(high, { ...prices, input: '999999999.999998' });
  assert.equal(a.total! - b.total!, BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(formatAmount(a.total! - b.total!, 'zh-CN'), '9,007.199254740991');
});
