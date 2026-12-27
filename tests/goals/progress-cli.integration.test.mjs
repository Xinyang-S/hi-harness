import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createConversationService } from '../../packages/conversations/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';
import { createGoalUpdateService } from '../../packages/notifications/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { testDirectory } from '../support/test-directory.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../../packages/client-sdk/dist/cli.js', import.meta.url));

test('progress CLI keeps history and new writes separate across goals and principals', async (t) => {
  const scope = { tenantId: 'tenant', accountId: 'account', agentId: 'chosen' };
  const context = { scope, principalId: 'reader', requestId: 'cli-test', traceId: 'cli-test' };
  const storage = await openSqliteStorage({ dataRoot: await testDirectory('hh-progress-cli-') });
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
  const create = (title) =>
    storage.goals.create(scope, {
      ownerPrincipalId: context.principalId,
      homeConversationId: 'main',
      title,
      description: 'Private goal details',
      kind: 'ongoing',
      doneWhen: [],
      rules: [],
    });
  const goal = await create('Rollout');
  const other = await create('Mobile');
  const { task } = await storage.tasks.create(scope, {
    owner: { goalId: goal.goalId },
    title: 'Verification',
    description: 'Private task note',
    doneWhen: [],
    worker: 'human',
  });
  async function publish(summary, subject = goal, kind = 'update') {
    const result = await storage.goalProgress.append(scope, {
      subject: { type: 'goal', id: subject.goalId },
      operationId: summary,
      summary,
      content: 'Full report ' + summary,
      actor: { type: 'agent', id: 'fixture' },
      runId: 'private-run',
      evidenceRefs: ['private-reference'],
      meta: { kind, ...(kind === 'risk' && { taskId: task.taskId }) },
    });
    assert.equal(result.status, 'created');
  }
  async function invoke(args, token = 'owner', agent = 'chosen') {
    const { stdout } = await run(process.execPath, [cli, 'progress', ...args], {
      env: { ...process.env, HH_URL: gateway.url, HH_API_TOKEN: token, HH_AGENT_ID: agent },
      timeout: 20000,
    });
    assert.doesNotMatch(stdout, /private|workspace|attachmentRef|\.hh-attachments/i);
    return JSON.parse(stdout);
  }
  const filter = ['--goal', goal.goalId];
  const rejected = (error) => error.code === 1 && !error.stdout;
  await publish('Start');
  await publish('Check manifest', goal, 'risk');
  await publish('Other scope', other);
  const initial = await invoke(['list', ...filter, '--limit', '1', '--timezone', 'Asia/Shanghai']);
  assert.ok(initial.nextCursor);
  assert.equal(initial.items[0].taskTitle, task.title);
  assert.deepEqual(initial.counts, { risk: 1, update: 0, insight: 0 });
  const report = initial.items[0];
  assert.equal(initial.latestSeq, report.seq);
  await publish('Insight', goal, 'insight');
  await publish('Concurrent write', other);
  await publish('Retest');
  await publish('Handoff');
  const older = await invoke(['list', ...filter, '--cursor', initial.nextCursor]);
  assert.deepEqual(
    older.items.map((row) => row.title),
    ['Start'],
  );
  assert.equal(older.latestSeq, undefined);
  assert.equal(older.nextCursor, undefined);
  await assert.rejects(
    invoke(['list', '--goal', other.goalId, '--cursor', initial.nextCursor]),
    rejected,
  );
  const delta = await invoke(['since', String(initial.latestSeq), ...filter, '--limit', '2']);
  assert.deepEqual(
    delta.items.map((row) => row.title),
    ['Insight', 'Retest'],
  );
  assert.equal(delta.nextAfterSeq, delta.items[1].seq);
  assert.equal(delta.hasMoreNewer, true);
  const tail = await invoke(['since', String(delta.nextAfterSeq), ...filter]);
  assert.deepEqual(
    tail.items.map((row) => row.title),
    ['Handoff'],
  );
  assert.equal(tail.hasMoreNewer, false);
  const empty = await invoke(['since', String(tail.nextAfterSeq), ...filter]);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.nextAfterSeq, tail.nextAfterSeq);
  const detail = await invoke(['show', report.updateId, ...filter]);
  assert.equal(detail.content, 'Full report Check manifest');
  assert.equal(detail.evidenceCount, 1);
  assert.equal(detail.taskId, task.taskId);
  await assert.rejects(invoke(['show', report.updateId, '--goal', other.goalId]), rejected);
  await assert.rejects(invoke(['show', report.updateId], 'other'), rejected);
  assert.deepEqual((await invoke(['list'], 'other')).items, []);
  assert.deepEqual((await invoke(['list'], 'owner', 'different')).items, []);
  assert.equal((await updates.feedV2(context)).items.length, 7);
});
