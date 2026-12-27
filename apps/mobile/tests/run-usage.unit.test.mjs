import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveRunHistory, mergeRunSummaries } from '../dist/features/chat/chat-projection.js';
import { reportedUsage, runUsageOverview, selectedUsage } from '../dist/features/chat/run-usage.js';
const usage = {
  inputTokens: 80,
  outputTokens: 20,
  totalTokens: 100,
  cachedInputTokens: 48,
  cacheWriteTokens: 14,
  reasoningOutputTokens: 10,
};
const run = (runId, tokenUsage, kind = 'human') => ({
  runId,
  tokenUsage,
  status: 'succeeded',
  startedAt: '2026-12-21T12:34:00Z',
  trigger: { kind, messageId: runId, summary: 'Automated run' },
});
const zero = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
const chat = {
  conversationId: 'main',
  messages: ['First', 'Second'].map((text) => ({
    role: 'assistant',
    text,
    createdAt: '2026-12-21T13:00:00Z',
    source: { kind: 'goal', conversationId: 'goal', runId: 'one' },
  })),
  runs: [
    run('missing'),
    run('zero', zero),
    { ...run('one', usage), status: 'running' },
    { ...run('two', usage, 'event'), status: 'failed' },
  ],
};
const rows = (snapshot = chat, scope = 'human') => deriveRunHistory(snapshot, scope, (key) => key);

test('loaded usage tracks selected scope, preserves zero and excludes forwarded Goal updates', () => {
  const human = runUsageOverview(rows(), false);
  assert.equal(human.total, 100);
  assert.equal(human.local, 3);
  assert.equal(human.reported, 2);
  assert.equal(human.live, true);
  const all = runUsageOverview(rows(chat, 'all'), false);
  assert.equal(all.entries.length, 5);
  assert.equal(all.local, 4);
  assert.equal(all.reported, 3);
  assert.equal(all.total, 200);
  assert.equal(all.entries.filter((entry) => entry.row.runId === 'one').length, 2);
});

test('rank by the reported total including failed runs, with zero ahead of missing data and stable ties', () => {
  const original = rows(chat, 'all');
  const most = runUsageOverview(original, true);
  assert.deepEqual(
    most.entries.map((e) => e.usage?.total),
    [100, 100, 0, undefined, undefined],
  );
  assert.deepEqual(
    most.entries.slice(0, 3).map((e) => e.row.runId),
    ['one', 'two', 'zero'],
  );
  assert.equal(most.peak, 100);
  assert.equal(original[0].conversationId, 'goal');
  assert.equal(runUsageOverview(rows({ ...chat, runs: [run('zero', zero)] }), false).total, 0);
});

test('loading older runs replaces overlapping receipts instead of adding cumulative samples', () => {
  const earlier = [run('first', usage), run('one', { ...usage, totalTokens: 9999 })];
  const runs = mergeRunSummaries(earlier, chat.runs);
  assert.equal(runUsageOverview(rows({ ...chat, runs }), false).total, 200);
  const corrected = { ...chat, runs: [run('one', { ...zero, totalTokens: 3 })] };
  assert.equal(runUsageOverview(rows(corrected), false).total, 3);
});

test('missing, malformed and overflowing reports never look like a zero total', () => {
  for (const totalTokens of [undefined, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(reportedUsage(run('x', { ...usage, totalTokens })), undefined);
  }
  assert.equal(runUsageOverview(rows({ ...chat, runs: [run('x')] }), false).total, undefined);
  const big = run('big', { ...usage, totalTokens: Number.MAX_SAFE_INTEGER });
  const overview = runUsageOverview(rows({ ...chat, runs: [big, run('other', usage)] }), false);
  assert.equal(overview.total, undefined);
  assert.equal(overview.reported, 2);
});
test('detail separates optional subsets, honors replacements, and never uses a different chat’s matching id', () => {
  const local = selectedUsage(chat, null, 'one');
  assert.deepEqual(local, {
    total: 100,
    input: 80,
    output: 20,
    cached: 48,
    written: 14,
    reasoning: 10,
    live: true,
  });
  const external = {
    ...run('one', { ...zero, cachedInputTokens: 0, reasoningOutputTokens: 1 }),
    conversationId: 'goal',
  };
  assert.equal(selectedUsage(chat, null, 'one', 'goal'), undefined);
  assert.equal(selectedUsage(chat, external, 'one', 'main').total, 100);
  assert.deepEqual(selectedUsage(chat, external, 'one', 'goal'), {
    total: 0,
    input: 0,
    output: 0,
    cached: 0,
    written: undefined,
    reasoning: undefined,
    live: false,
  });
  assert.equal(selectedUsage(chat, { ...external, runId: 'two' }, 'one', 'goal'), undefined);
});
