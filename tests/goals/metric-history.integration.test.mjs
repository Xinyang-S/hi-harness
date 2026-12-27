import assert from 'node:assert/strict';
import test from 'node:test';
import { createConversationService } from '../../packages/conversations/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';
import { createGoalUpdateService } from '../../packages/notifications/dist/index.js';
import { createGatewayClient, createChatClient } from '../../packages/client-sdk/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { testDirectory } from '../support/test-directory.mjs';

test('metric history is scoped by the selected report and emits only matching card data', async (t) => {
  const scope = { tenantId: 'test', accountId: 'account', agentId: 'owner' };
  const context = { scope, principalId: 'reader', requestId: 'report', traceId: 'report' };
  const storage = await openSqliteStorage({ dataRoot: await testDirectory('hh-history-metrics-') });
  const conversations = createConversationService({
    storage,
    runtimeProfileId: 'fixture',
    authorizeDispatch: async () => assert.fail(),
  });
  const updates = createGoalUpdateService({ storage });
  const gateway = await startGateway(
    { host: '127.0.0.1', port: 0 },
    {
      conversations,
      services: { updates },
      status: { protocolVersion: 1, persistence: 'sqlite', execution: 'external' },
      authenticate: async (token, agentId) => ({
        ...context,
        scope: { ...scope, agentId },
        principalId: token === 'other' ? 'other' : context.principalId,
      }),
    },
  );
  t.after(async () => {
    await gateway.close();
    await conversations.close();
    await storage.close();
  });
  function clients(token = 'reader', agentId = 'owner') {
    const api = createGatewayClient({ baseUrl: gateway.url, token, agentId });
    return {
      api,
      chat: createChatClient({ request: (path, method, body) => api.request(method, path, body) }),
    };
  }
  const { api, chat } = clients();
  const create = (title) =>
    storage.goals.create(scope, {
      ownerPrincipalId: context.principalId,
      homeConversationId: 'private',
      title,
      description: 'Private goal details',
      kind: 'ongoing',
      doneWhen: [],
      rules: [],
    });
  const goal = await create('First');
  const other = await create('Second');
  const task = async (title) =>
    (
      await storage.tasks.create(scope, {
        owner: { goalId: goal.goalId },
        title,
        description: 'Private task note',
        doneWhen: [],
        worker: 'agent',
      })
    ).task;
  const first = await task('A'),
    second = await task('B');
  async function publish(summary, taskId, cardTitle = 'Speed', target = goal) {
    const result = await storage.goalProgress.append(scope, {
      subject: { type: 'goal', id: target.goalId },
      operationId: summary,
      summary,
      content: 'Private report',
      actor: { type: 'agent', id: 'private-actor' },
      runId: 'private-run',
      evidenceRefs: ['private-ref'],
      meta: { kind: 'update', ...(taskId && { taskId }) },
      ...(cardTitle && {
        card: {
          title: cardTitle,
          metrics: [{ label: 'Duration', value: '23 ms', target: '20 ms', note: 'Sample' }],
        },
      }),
    });
    assert.equal(result.status, 'created');
  }
  await publish('Oldest', first.taskId);
  for (let n = 0; n < 28; n++) await publish('Private unrelated ' + n, second.taskId);
  await publish('Private card', first.taskId, 'Other');
  await publish('No card', first.taskId, null);
  await publish('Goal report');
  await publish('Latest', first.taskId);
  await publish('Private other goal', undefined, 'Speed', other);
  const feed = await chat.goalUpdatesFeedV2({ goalId: goal.goalId });
  const id = (title) => feed.items.find((row) => row.title === title).updateId;
  const selected = id('Latest');
  const page = await chat.goalMetricHistory(selected);
  assert.equal(page.taskId, first.taskId);
  assert.equal(page.examined, 30);
  assert.deepEqual(
    page.reports.map((row) => row.title),
    ['Latest'],
  );
  assert.ok(page.nextCursor);
  const older = await chat.goalMetricHistory(selected, page.nextCursor);
  assert.deepEqual(
    older.reports.map((row) => row.title),
    ['Oldest'],
  );
  assert.equal(older.nextCursor, undefined);
  assert.doesNotMatch(JSON.stringify([page, older]), /private|actor|content|evidence|runId/i);
  const wide = await chat.goalMetricHistory(id('Goal report'));
  assert.deepEqual(
    wide.reports.map((row) => row.title),
    ['Goal report'],
  );
  assert.equal(wide.taskId, undefined);
  const otherId = (await chat.goalUpdatesFeedV2({ goalId: other.goalId })).items[0].updateId;
  await assert.rejects(
    chat.goalMetricHistory(otherId, page.nextCursor),
    (error) => error.status === 400,
  );
  for (const promise of [
    () => chat.goalMetricHistory(id('No card')),
    () => clients('other').chat.goalMetricHistory(selected),
    () => clients('reader', 'foreign').chat.goalMetricHistory(selected),
  ]) {
    await assert.rejects(promise(), (error) => error.status === 404);
  }
  const path = '/v1/goal-updates/v2/items/' + selected + '/metrics';
  for (const suffix of ['?taskId=foreign', '?cursor=', '?cursor=a&cursor=b', '?limit=99'])
    await assert.rejects(api.request('GET', path + suffix), (error) => error.status === 400);
});
