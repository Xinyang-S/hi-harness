import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { createConversationService } from '../../packages/conversations/dist/index.js';
import { createDebugExecution, debugContext } from '../../packages/conversations/dist/debug.js';
import { modelReferenceChecks } from '../../apps/runtime-service/dist/bootstrap/conversations/model-reference-checks.js';

const context = {
  scope: { tenantId: 'test', accountId: 'alice', agentId: 'assistant' },
  principalId: 'alice',
  requestId: 'request',
  traceId: 'trace',
};
const id = 'selected-config';
const model = { id: 'same-name', configurationId: id };
const other = { id: model.id, configurationId: 'different-config' };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'hh-model-references-'));
  const storage = await openSqliteStorage({ dataRoot: directory });
  const queue = createConversationService({
    storage,
    execution: createDebugExecution(storage, 0),
    context: debugContext,
    runtimeProfileId: 'debug',
    authorizeDispatch: async () => undefined,
  });
  t.after(async () => {
    await queue.close();
    await storage.close();
    await rm(directory, { recursive: true, force: true });
  });
  async function seed(callback) {
    await storage.transaction(context, async (tx) => {
      const save = (collection, key, value) =>
        tx.put(collection, { id: key, expectedRevision: null, value });
      const chat = (conversationId, purpose, overrides = {}) =>
        save('conversation-views', conversationId, {
          conversationId,
          purpose,
          title: 'Label ' + conversationId,
          createdAt: '2026-12-01T00:00:00.000Z',
          agentId: 'assistant',
          accountId: 'alice',
          runtimeProfileId: 'debug',
          ...overrides,
        });
      const run = async (runId, conversationId, status, choice = model) => {
        await save('conversation-run-index', runId, conversationId);
        await save('conversation-run-details', runId, {
          run: { runId, conversationId, status, messages: [{ text: 'private message' }] },
          session: { model: choice, nativeSessionId: 'private-id' },
          events: [{ payload: 'private event' }],
        });
      };
      await callback({ chat, run, save });
    });
  }
  return { queue, seed };
}

test('effective selections and retained run models are grouped by chat without exposing transcript data', async (t) => {
  const { seed, queue } = await fixture(t);
  await seed(async ({ chat, run, save }) => {
    await chat('main', 'main', { runtimeModel: other });
    await save('agent-runtime-selection', 'default', { profileId: 'debug', model });
    await chat('inherited', 'goal');
    await chat('custom', 'goal');
    await save('goal-runtime-model', 'custom', { profileId: 'debug', model: other });
    await chat('archive', 'history', {
      runtimeModel: model,
      sidechatArchived: true,
      historySession: { cwd: 'private-path' },
    });
    await chat('switched', 'history', { runtimeModel: other });
    await run('one', 'switched', 'running');
    await run('two', 'switched', 'awaiting_approval');
    await run('three', 'orphan', 'unknown_outcome');
    await run('four', 'main', 'running', other);
    for (const status of ['succeeded', 'failed', 'cancelled']) await run(status, 'custom', status);
  });
  const result = await queue.modelReferences(context, id);
  assert.equal(result.total, 5);
  assert.deepEqual(
    result.conversations.map((row) => [row.conversationId, row.selected, row.unfinishedRuns]),
    [
      ['switched', false, 2],
      ['orphan', false, 1],
      ['archive', true, 0],
      ['inherited', true, 0],
      ['main', true, 0],
    ],
  );
  assert.equal(result.conversations[2].archived, true);
  assert.ok(!JSON.stringify(result).includes('private'));
  const different = { ...context, scope: { ...context.scope, agentId: 'different' } };
  assert.deepEqual(await queue.modelReferences(different, id), { total: 0, conversations: [] });
});

test('bounded previews retain the total and prioritize live runs beyond the first storage batch', async (t) => {
  const { queue, seed } = await fixture(t);
  await seed(async ({ chat, run }) => {
    for (let i = 0; i < 35; i++) {
      await chat('side-' + i, 'history', { runtimeModel: model });
      await run('run-' + i, 'side-' + i, 'succeeded');
    }
    await run('tail', 'z-live', 'starting');
  });
  const result = await queue.modelReferences(context, id);
  assert.equal(result.total, 36);
  assert.equal(result.conversations.length, 20);
  assert.equal(result.conversations[0].conversationId, 'z-live');
});

test('output review and live chats still block deletion independently of advisory memory choices', async () => {
  let occupied = false,
    reviewModel = other;
  const queue = { modelReferences: async () => ({ total: occupied ? 1 : 0, conversations: [] }) };
  const outputs = { settings: async () => ({ reviewModel }) };
  const checks = modelReferenceChecks(
    () => ({ queue, outputs }),
    async () => ({ model, graphModel: { model }, direct: { endpoint: 'private' } }),
  );
  assert.deepEqual(await checks.references(context, id), {
    outputReview: false,
    total: 0,
    conversations: [],
    memoryGeneration: true,
    memoryGraph: true,
  });
  await checks.assertUnused(context, id);
  occupied = true;
  await assert.rejects(checks.assertUnused(context, id), { code: 'conflict' });
  occupied = false;
  reviewModel = model;
  assert.equal((await checks.references(context, id)).outputReview, true);
  await assert.rejects(checks.assertUnused(context, id), { code: 'conflict' });
});
