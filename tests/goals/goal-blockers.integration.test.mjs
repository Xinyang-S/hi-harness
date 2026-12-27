import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { createDesktopGoals } from '../../apps/runtime-service/dist/bootstrap/goals/desktop-goals.js';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';
import { goalBlockers } from '../../packages/goals/dist/task-blockers.js';
import { testDirectory } from '../support/test-directory.mjs';

const scope = { tenantId: 'test', accountId: 'test', agentId: 'default' };

test('a diamond counts each dependent once, flags other blockers and never publishes task bodies', async (t) => {
  const storage = await openSqliteStorage({ dataRoot: await testDirectory('hh-blockers-') });
  const gateway = await startGateway(
    { host: '127.0.0.1', port: 0 },
    {
      authenticate: async () => ({ scope, principalId: 'owner' }),
      desktopGoals: createDesktopGoals(storage, {}, {}, {}),
    },
  );
  t.after(async () => {
    await gateway.close();
    await storage.close();
  });
  const api = createGatewayClient({ baseUrl: gateway.url, token: 'synthetic-token' });
  const chat = createChatClient({
    request: (path, method = 'GET', body) => api.request(method, path, body),
  });
  const createGoal = (ownerPrincipalId) =>
    storage.goals.create(scope, {
      ownerPrincipalId,
      title: 'Launch',
      description: 'Test',
      kind: 'ongoing',
      homeConversationId: 'home',
    });
  const { goalId } = await createGoal('owner');
  const other = await createGoal('other');
  const add = async (title, worker, dependsOn = []) => {
    const result = await storage.tasks.create(scope, {
      owner: { goalId },
      worker,
      title,
      description: 'private findings',
      dependsOn: dependsOn.map((parent) => parent.taskId),
    });
    return result.task;
  };
  const root = await add('Supply data', 'human');
  const left = await add('Summarize', 'agent', [root]);
  const right = await add('Check', 'human', [root]);
  const last = await add('Ship', 'agent', [left, right]);
  await add('Independent', 'human');
  const inspect = () => chat.goalBlockers(goalId);
  const graph = await inspect();
  assert.equal(graph.status, 'ready');
  assert.equal(graph.blockedCount, 3);
  assert.equal(graph.items.length, 4);
  assert.equal(graph.items[0].taskId, root.taskId);
  assert.equal(graph.items[0].soleCount, 2);
  assert.equal(graph.items[0].affectedCount, 3);
  assert.equal(graph.items.find((t) => t.taskId === left.taskId).soleCount, 0);
  assert.equal(graph.items.find((t) => t.taskId === last.taskId).blockedBy.length, 2);
  assert.doesNotMatch(
    JSON.stringify(graph),
    /private findings|description|confirmation|conversationId/,
  );
  await assert.rejects(chat.goalBlockers(other.goalId), { status: 404 });
  const update = async (task, state) => {
    const result = await storage.tasks.update(scope, {
      taskId: task.taskId,
      expectedRevision: task.revision,
      patch: { state },
    });
    return result.task;
  };
  await update(root, 'done');
  assert.equal((await inspect()).blockedCount, 1);
  await update(left, 'done');
  const closed = await update(right, 'closed');
  const now = await inspect();
  assert.equal(now.items[0].taskId, right.taskId);
  assert.equal(now.items[0].state, 'closed');
  assert.equal(now.items[0].soleCount, 1);
  const reopened = await update(closed, 'open');
  await update(reopened, 'done');
  assert.deepEqual(await inspect(), { status: 'ready', goalId, blockedCount: 0, items: [] });
});

test('closed prerequisites stop traversal and an oversized or inconsistent graph has no partial ranking', () => {
  const row = (taskId, blockedBy = [], state = 'open') => ({
    taskId,
    title: taskId,
    state,
    worker: 'human',
    blockedBy,
    revision: 1,
    dueAt: null,
  });
  const report = goalBlockers('g', [row('a'), row('b', ['a'], 'closed'), row('c', ['b'])]);
  assert.deepEqual(
    report.items.map((item) => item.taskId),
    ['b', 'c'],
  );
  assert.equal(report.blockedCount, 1);
  assert.deepEqual(
    goalBlockers(
      'g',
      Array.from({ length: 501 }, (_, i) => row(String(i))),
    ),
    { status: 'too_large', goalId: 'g', limit: 500 },
  );
  assert.throws(() => goalBlockers('g', [row('a', ['b']), row('b', ['a'])]));
  assert.throws(() => goalBlockers('g', [row('a', ['missing'])]));
});
