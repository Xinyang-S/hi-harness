import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { backgroundBudgetLimits, type BackgroundBudgetSnapshot } from '@hi-harness/contracts';
import { compareBudgetLimits, largestLimit } from './compare-budget-limits.js';
import { BudgetComparison } from './budget-comparison.js';
import { initializeLanguage } from '../../i18n/locale.js';

function report(
  usedTokens: number | null = 8_000_000,
  calls = 3,
  usageCalls = 3,
): BackgroundBudgetSnapshot {
  return {
    usedTokens,
    usage: {
      user: { calls: 4, usageCalls: 4, totalTokens: 90_123_456 },
      unknown: { calls: 1, usageCalls: 1, totalTokens: 70_654_321 },
      background: { calls, usageCalls, totalTokens: calls === 0 ? null : usedTokens },
    },
    limit: 10_000_000,
    timezone: 'UTC',
    pendingTimezone: null,
    cycleStart: '2026-12-01T08:00:00Z',
    cycleEnd: '2026-12-02T08:00:00Z',
    remindersEnabled: false,
    resetTime: '08:00',
    observedAt: '2026-12-01T14:00:00Z',
    remainingTokens: 2_000_000,
    usedRatio: 0.8,
    timeProgress: 0.5,
    aheadPercentagePoints: 30,
    allowed: true,
    pausedByUser: false,
    mergeLevel: 'conservative',
    mergeWindowMs: 600_000,
    reminderStage: 'restrained',
    reason: 'ahead_of_time',
  };
}

test('apply only observed background usage, keeping real spend independent of the proposed amount', () => {
  const snapshot = report();
  const first = compareBudgetLimits(snapshot, '3000000');
  assert.equal(first.kind, 'ready');
  assert.equal(first.used, 8_000_000);
  assert.equal(first.total, 11_000_000);
  assert.deepEqual(
    first.options.map((r) => r.limit),
    backgroundBudgetLimits,
  );
  assert.deepEqual(first.options[0], { limit: 10_000_000, delta: -1_000_000, fraction: 1 });
  assert.equal(first.options[1]?.delta, 19_000_000);
  assert.equal(first.options[1]?.fraction, 11 / 30);
  assert.deepEqual(snapshot, report());
  const unlimited: BackgroundBudgetSnapshot = { ...snapshot, limit: null };
  const atLimit = compareBudgetLimits(unlimited, '2000000');
  assert.equal(atLimit.kind, 'ready');
  assert.equal(atLimit.options[0]?.delta, 0);
  assert.equal(atLimit.options[0]?.fraction, 1);
});

test('distinguish no calls, partial reports, missing and inconsistent counts', () => {
  const empty = compareBudgetLimits(report(0, 0, 0), '');
  assert.equal(empty.kind, 'ready');
  assert.equal(empty.options[0]?.fraction, 0);
  const partial = compareBudgetLimits(report(8, 5, 2), '4');
  assert.equal(partial.kind, 'ready');
  assert.equal(partial.missing, 3);
  assert.equal(partial.total, 12);
  for (const bad of [
    report(null, 3, 0),
    report(0, 1, 0),
    report(1, 0, 0),
    report(20, 2, 3),
    report(-1),
    report(Number.MAX_SAFE_INTEGER),
    { ...report(), usedTokens: 4 },
  ])
    assert.equal(compareBudgetLimits(bad, '1').kind, 'missing');
});

test('accept exact tier boundaries and reject negative, rounded or out of range input', () => {
  for (const amount of ['-1', ' 2', '1.0', '3e02', '1,000', '十', String(largestLimit + 1)])
    assert.equal(compareBudgetLimits(report(), amount).kind, 'invalid');
  for (const limit of backgroundBudgetLimits) {
    const result = compareBudgetLimits(report(0, 0, 0), String(limit));
    assert.equal(result.kind, 'ready');
    assert.equal(result.options.find((row) => row.limit === limit)?.delta, 0);
  }
});

let language = 'en';
const channel = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
before(() => {
  Object.defineProperties(globalThis, {
    window: {
      value: { addEventListener() {}, localStorage: { getItem: () => language } },
      configurable: true,
    },
    document: { value: { documentElement: { lang: '' } }, configurable: true },
    BroadcastChannel: { value: undefined, configurable: true },
  });
});
after(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'document');
  if (channel) Object.defineProperty(globalThis, 'BroadcastChannel', channel);
});
function render(
  snapshot: BackgroundBudgetSnapshot,
  value = 'unlimited',
  stale = false,
  disabled = false,
) {
  initializeLanguage();
  return renderToStaticMarkup(
    <BudgetComparison
      snapshot={snapshot}
      value={value}
      stale={stale}
      disabled={disabled}
      select={assert.fail}
    />,
  );
}

test('show current and draft limits alongside coverage and manual pause in both languages', () => {
  language = 'en';
  const snapshot = { ...report(10_000_000, 5, 3), pausedByUser: true };
  const english = render(snapshot);
  assert.equal(english.match(/type="button"/g)?.length, 8);
  assert.equal(english.match(/aria-pressed="true"/g)?.length, 1);
  assert.match(english, /Limit reached/);
  assert.match(english, /Current/);
  assert.match(english, /2 of 5 background calls/);
  assert.match(english, /keep it paused/);
  assert.match(english, /Draft limit set to Unlimited/);
  assert.doesNotMatch(english, /90,123,456|70,654,321/);
  language = 'zh-CN';
  const chinese = render(snapshot);
  assert.match(chinese, /比较每日上限/);
  assert.match(chinese, /已达上限/);
  assert.match(chinese, /不会恢复自动工作/);
  assert.match(chinese, /2 次未上报用量/);
});

test('withhold comparisons on refresh failure or missing usage and disable choices while saving', () => {
  language = 'en';
  const stale = render(report(), '10000000', true);
  assert.doesNotMatch(stale, /type="button"|tokens left|<input/);
  const missing = render(report(null, 3, 0));
  assert.match(missing, /Usage is unavailable/);
  assert.doesNotMatch(missing, /type="button"/);
  const saving = render({ ...report(10_100_000), limit: null }, '10000000', false, true);
  assert.equal(saving.match(/disabled=""/g)?.length, 8);
  assert.match(saving, /100,000 over/);
  assert.match(saving, /Draft limit set to 10,000,000/);
});
