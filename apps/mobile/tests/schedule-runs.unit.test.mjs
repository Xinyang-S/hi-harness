import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatClient } from '@hi-harness/client-sdk';
import {
  hasGoalTarget,
  readRunHistory,
  runElapsed,
  runFailure,
  runTime,
} from '../dist/features/schedules/schedule-runs.js';

const newest = {
  plannedAt: '2026-10-25T05:00:00.000Z',
  conversationId: 'goal-chat',
  state: 'queued',
};
const earlier = { ...newest, plannedAt: '2026-10-24T05:00:00.000Z', state: 'unconfirmed' };

test('only fixed goal targets or their untargeted legacy equivalents expose run history', () => {
  const source = { goalId: 'source' };
  assert.equal(hasGoalTarget({ source }), true);
  assert.equal(hasGoalTarget({ source: {} }), false);
  assert.equal(hasGoalTarget({ source: {}, target: { type: 'goal_session', id: 'chosen' } }), true);
  assert.equal(hasGoalTarget({ source, target: { type: 'main_session', id: 'other' } }), false);
  assert.equal(hasGoalTarget({ source, target: { type: 'decision' } }), false);
});

test('the SDK fetches one page at a time, retries the original cursor and reconciles a repeated occurrence', async () => {
  const calls = [];
  const cursor = 'schedule:item:2026-10-25T05:00:00.000Z';
  const updated = { ...newest, state: 'succeeded' };
  const client = createChatClient({
    request: async (path, method = 'GET') => {
      calls.push([path, method]);
      if (calls.length === 1) return { items: [newest], nextCursor: cursor };
      if (calls.length === 2) throw Error('offline');
      return { items: [earlier, updated] };
    },
  });
  const first = await readRunHistory(client, 'item');
  await assert.rejects(readRunHistory(client, 'item', first), /offline/);
  const all = await readRunHistory(client, 'item', first);
  assert.deepEqual(first.items, [newest]);
  assert.deepEqual(all.items, [updated, earlier]);
  assert.equal(all.nextCursor, undefined);
  await assert.rejects(readRunHistory(client, 'item', all), /No earlier/);
  const path = '/v1/schedules/item/runs';
  const next = path + '?cursor=' + encodeURIComponent(cursor);
  assert.deepEqual(calls, [
    [path, 'GET'],
    [next, 'GET'],
    [next, 'GET'],
  ]);
});

test('switching schedules, mismatched conversations, invalid times and cursor cycles fail before merging pages', async () => {
  const first = await readRunHistory(
    { goalScheduleRuns: async () => ({ items: [newest], nextCursor: 'a' }) },
    'plan',
  );
  await assert.rejects(readRunHistory({}, 'another', first), /No earlier/);
  for (const row of [
    { ...earlier, conversationId: 'main' },
    { ...earlier, plannedAt: 'invalid' },
  ]) {
    await assert.rejects(
      readRunHistory({ goalScheduleRuns: async () => ({ items: [row] }) }, 'plan', first),
      /Invalid scheduled/,
    );
  }
  const second = await readRunHistory(
    { goalScheduleRuns: async () => ({ items: [earlier], nextCursor: 'b' }) },
    'plan',
    first,
  );
  await assert.rejects(
    readRunHistory(
      { goalScheduleRuns: async () => ({ items: [], nextCursor: 'a' }) },
      'plan',
      second,
    ),
    /Repeated/,
  );
});

test('a newer host state is never interpreted as a confirmed outcome', async () => {
  const page = await readRunHistory(
    { goalScheduleRuns: async () => ({ items: [{ ...newest, state: 'future_state' }] }) },
    'plan',
  );
  assert.equal(page.items[0].state, 'unconfirmed');
});

test('times identify the two fall-back hours and elapsed time uses actual timestamps only', () => {
  const startedAt = '2026-11-01T05:30:00.000Z',
    endedAt = '2026-11-01T06:30:00.082Z';
  assert.notEqual(
    runTime(startedAt, 'en-US', 'America/New_York'),
    runTime(endedAt, 'en-US', 'America/New_York'),
  );
  assert.equal(runElapsed({ startedAt, endedAt }), '01:00:00.082');
  assert.equal(runElapsed({ startedAt, endedAt: startedAt }), '00:00:00');
  assert.equal(runElapsed({ startedAt: endedAt, endedAt: startedAt }), undefined);
  assert.equal(runElapsed({ plannedAt: startedAt, endedAt }), undefined);
  assert.equal(runTime(endedAt, 'zh-CN', 'Invalid/Timezone'), endedAt);
  assert.equal(runTime('invalid', 'zh-CN'), '—');
  assert.equal(runFailure('background_start_expired'), 'expired');
  assert.equal(runFailure('model_rate_limited'), 'rate');
  assert.equal(runFailure('unexpected new reason'), 'unknown');
});
