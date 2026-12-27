import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatClient } from '@hi-harness/client-sdk';
import { loadTaskUpdate, loadTaskUpdates, pageSize } from '../dist/features/work/task-updates.js';

const task = { taskId: 'task-1', goalId: 'goal-1' };
const item = { ...task, updateId: 'summary', title: 'Report', kind: 'risk', preview: 'Short' };
const earlier = { ...item, updateId: 'older', kind: 'insight' };

test('requests bounded task and goal scoped pages and returns to newer results', async () => {
  const paths = [];
  const client = createChatClient({
    request: async (path, method) => {
      paths.push([path, method]);
      return path.includes('cursor=')
        ? { items: [earlier] }
        : { items: [item], nextCursor: 'prior' };
    },
  });
  const latest = await loadTaskUpdates(client, task, []);
  const prior = await loadTaskUpdates(client, task, [latest.nextCursor]);
  assert.deepEqual(prior.items, [earlier]);
  assert.equal(prior.nextCursor, undefined);
  assert.deepEqual(await loadTaskUpdates(client, task, prior.cursors.slice(0, -1)), latest);
  const first = '/v1/tasks/task-1/progress?limit=' + pageSize + '&goalId=goal-1';
  const older = '/v1/tasks/task-1/progress?cursor=prior&limit=' + pageSize + '&goalId=goal-1';
  assert.deepEqual(paths, [
    [first, 'GET'],
    [older, 'GET'],
    [first, 'GET'],
  ]);
});
test('opens only the requested update detail and preserves the full evidence', async () => {
  const paths = [];
  const detail = {
    ...item,
    content: 'Report '.repeat(1000),
    evidenceRefs: ['artifact:01'],
    attachments: [{ name: 'notes.md', ref: '1' }],
    card: { title: 'Demo', metrics: [] },
  };
  const client = createChatClient({
    request: async (path, method) => {
      paths.push([path, method]);
      return detail;
    },
  });
  assert.deepEqual(await loadTaskUpdate(client, task, item), detail);
  assert.deepEqual(paths, [['/v1/goal-updates/v2/items/summary', 'GET']]);
});
test('rejects an unlinked task, other tasks and wrong goal or report identities', async () => {
  await assert.rejects(loadTaskUpdates({}, { ...task, goalId: null }, []), /not linked/);
  for (const invalid of [
    { ...item, goalId: 'other' },
    { ...item, taskId: 'other' },
    { ...item, taskId: undefined },
    { ...item, updateId: '' },
  ]) {
    await assert.rejects(
      loadTaskUpdates({ taskProgress: async () => ({ items: [invalid] }) }, task, []),
      /Unexpected/,
    );
    await assert.rejects(loadTaskUpdate({}, task, invalid), /Unexpected/);
    await assert.rejects(
      loadTaskUpdate({ goalUpdateDetailV2: async () => invalid }, task, item),
      /Unexpected/,
    );
  }
  await assert.rejects(
    loadTaskUpdate({ goalUpdateDetailV2: async () => earlier }, task, item),
    /Unexpected/,
  );
});
test('rejects duplicate or stalled results and permits a genuine empty final page', async () => {
  for (const page of [
    { items: Array(pageSize + 1).fill(item) },
    { items: [item, item] },
    { items: [item], nextCursor: 'one' },
    { items: [], nextCursor: 'three' },
  ]) {
    await assert.rejects(
      loadTaskUpdates({ taskProgress: async () => page }, task, ['one', 'two']),
      /Duplicate|Invalid/,
    );
  }
  const result = await loadTaskUpdates({ taskProgress: async () => ({ items: [] }) }, task, []);
  assert.deepEqual(result.items, []);
  assert.equal(result.nextCursor, undefined);
});
