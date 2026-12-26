import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { createConversationService } from '../../packages/conversations/dist/index.js';
import { createDebugExecution, debugContext } from '../../packages/conversations/dist/debug.js';
import {
  createBackgroundBudgetService,
  createModelUsageService,
  currentModelUsageSource,
} from '../../packages/model-usage/dist/index.js';
import { createSubagentResults } from '../../apps/runtime-service/dist/bootstrap/conversations/subagent-results.js';

const context = {
  scope: { tenantId: 't', accountId: 'a', agentId: 'pa' },
  principalId: 'alice',
  requestId: 'r',
  traceId: 'r',
};

async function fixture(t, purpose = 'main') {
  const dataRoot = await mkdtemp(join(tmpdir(), 'hh-child-budget-'));
  const submissions = [];
  let storage,
    queue,
    bridge,
    budget,
    result,
    loseReceipt = false;
  const errors = [];
  async function open() {
    storage = await openSqliteStorage({ dataRoot });
    budget = createBackgroundBudgetService({ storage, usage: storage.stats.usage });
    const execution = createDebugExecution(storage, purpose === 'cancel' ? 60_000 : 0);
    let source;
    queue = createConversationService({
      storage,
      runtimeProfileId: 'codex',
      authorizeDispatch: async () => {},
      canStartBackground: budget.checkAdmission,
      pollIntervalMs: 20,
      context: {
        compile(ctx, input) {
          source = currentModelUsageSource(ctx);
          return debugContext.compile(ctx, input);
        },
      },
      execution: {
        ...execution,
        submit(ctx, request) {
          submissions.push({ trigger: request.trigger, source });
          return execution.submit(ctx, request);
        },
      },
    });
    bridge = createSubagentResults({
      storage,
      directory: join(dataRoot, 'results'),
      conversations: {
        ...queue,
        async deliver(...args) {
          const receipt = await queue.deliver(...args);
          if (loseReceipt) {
            loseReceipt = false;
            throw Error('lost receipt');
          }
          return receipt;
        },
      },
      runtimes: { readSubagentResult: async () => result },
      onError: (error) => errors.push(error.message),
    });
  }
  async function close() {
    await bridge.close();
    await queue.close();
    await storage.close();
  }
  await open();
  t.after(async () => {
    await close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  const main = await queue.main(context);
  let parent = main;
  if (purpose === 'goal') {
    const goal = await storage.goals.create(context.scope, {
      ownerPrincipalId: context.principalId,
      homeConversationId: main.conversationId,
      title: 'Report',
      description: 'Collect results',
      kind: 'ongoing',
    });
    parent = await queue.goal(context, { goalId: goal.goalId, title: goal.title });
  } else if (purpose === 'history') {
    parent = await queue.create(context, {
      title: 'Research',
      historyProfileId: 'codex',
      clientConversationId: 'draft',
    });
  }
  const { conversationId } = parent;
  const turns = async () => (await queue.snapshot(context, conversationId)).turns;
  const input = { conversationId, clientMessageId: 'delegate', text: 'Check the report' };
  if (purpose === 'event') {
    await queue.deliver(context, {
      ...input,
      wake: 'now',
      trigger: { kind: 'event', sourceId: 'timer', summary: 'Check' },
    });
  } else {
    await queue.send(context, input);
  }
  await t.waitFor(async () =>
    assert.equal((await turns())[0].state, purpose === 'cancel' ? 'running' : 'succeeded'),
  );
  const parentRunId = (await turns())[0].runId;
  assert.ok(parentRunId);
  await createModelUsageService({ store: storage.stats.usage, onError: assert.fail }).record(
    context,
    {
      id: 'prior',
      scenario: 'goal_chat',
      source: 'background',
      sessionId: 'prior',
      title: 'Earlier work',
      sequence: 1,
      occurredAt: new Date().toISOString(),
      usage: { inputTokens: 99_999_999, outputTokens: 1 },
    },
  );
  return {
    submissions,
    errors,
    turns,
    parentRunId,
    get budget() {
      return budget;
    },
    async cancel() {
      await queue.cancelTurn(context, conversationId, (await turns())[0].turnId);
      await t.waitFor(async () => assert.equal((await turns())[0].state, 'cancelled'));
    },
    async goalState(state) {
      const goal = await storage.goals.get(context.scope, parent.goalId);
      const updated = await storage.goals.update(context.scope, {
        goalId: goal.goalId,
        expectedRevision: goal.revision,
        patch: { state },
      });
      assert.equal(updated.status, 'updated');
    },
    async legacy() {
      await storage.transaction(context, async (tx) => {
        const collection = 'runtime-subagent-results';
        const [row] = (await tx.list(collection, { limit: 1 })).items;
        const { requestedRunId, ...value } = row.value;
        assert.equal(requestedRunId, parentRunId);
        await tx.put(collection, { id: row.id, expectedRevision: row.revision, value });
      });
    },
    loseReceipt() {
      loseReceipt = true;
    },
    async reopen() {
      await close();
      await open();
    },
    async resume() {
      await bridge.resume(context);
      await Promise.all([queue.resume(context), queue.resume(context)]);
    },
    async observe(kind, extra = {}) {
      if (kind === 'completed') result = { nativeId: 'one', status: 'completed', text: 'Findings' };
      await bridge.observe(context, {
        profileId: 'codex',
        conversationId,
        parentThreadId: 'parent',
        childThreadId: 'child',
        activityId: kind,
        kind,
        ...extra,
      });
    },
  };
}

for (const purpose of ['main', 'goal', 'history']) {
  test(
    'a directly requested child result respects pause and survives a lost receipt: ' + purpose,
    async (t) => {
      const f = await fixture(t, purpose);
      const { cycleStart } = await f.budget.update(context, { paused: true });
      await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
      await f.reopen();
      f.loseReceipt();
      await f.observe('completed');
      await t.waitFor(async () =>
        assert.equal((await f.turns())[1]?.reason, 'background_paused_by_user'),
      );
      assert.deepEqual(f.errors, ['lost receipt']);
      await f.reopen();
      await f.resume();
      assert.equal(f.submissions.length, 1);
      await f.budget.update(context, { paused: false });
      await f.resume();
      await t.waitFor(async () =>
        assert.notEqual((await f.turns())[1]?.reason, 'background_paused_by_user'),
      );
      assert.notEqual((await f.turns())[1]?.reason, 'background_budget_exhausted');
      await t.waitFor(async () => assert.equal((await f.turns())[1].state, 'succeeded'));
      await f.reopen();
      await f.resume();
      assert.equal((await f.turns()).length, 2);
      assert.equal(f.submissions.length, 2);
      const { trigger, source } = f.submissions[1];
      assert.equal(trigger.kind, 'platform');
      assert.equal(trigger.userAction, 'subagent_result');
      assert.equal(source, 'user');
      assert.equal(await f.budget.claimPauseNotification(context, cycleStart), false);
    },
  );
}

for (const reason of ['event', 'unbound', 'new interaction', 'automatic', 'legacy']) {
  test(
    'an unverified child result remains subject to the background limit: ' + reason,
    async (t) => {
      const f = await fixture(t, reason === 'event' ? 'event' : 'main');
      await f.observe('started', {
        ...(reason !== 'unbound' ? { parentRunId: f.parentRunId } : {}),
        userRequested: reason !== 'automatic',
      });
      if (reason === 'legacy') await f.legacy();
      if (reason === 'new interaction') await f.observe('interacted');
      await f.observe('completed');
      await t.waitFor(async () =>
        assert.equal((await f.turns())[1]?.reason, 'background_budget_exhausted'),
      );
      await f.reopen();
      await f.resume();
      assert.equal(f.submissions.length, 1);
      await f.budget.update(context, { limit: 200_000_000 });
      await f.resume();
      await t.waitFor(async () => assert.equal((await f.turns())[1].state, 'succeeded'));
      assert.equal(f.submissions[1].source, 'background');
      assert.equal(f.submissions[1].trigger.userAction, undefined);
    },
  );
}

test('a cancelled delegation cannot wake the parent conversation', async (t) => {
  const f = await fixture(t, 'cancel');
  await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
  await f.cancel();
  await f.observe('completed');
  await f.reopen();
  await f.resume();
  assert.equal((await f.turns()).length, 1);
  assert.deepEqual(f.errors, []);
});

test('a paused Goal defers a direct child result until the Goal resumes', async (t) => {
  const f = await fixture(t, 'goal');
  await f.observe('interacted', { parentRunId: f.parentRunId, userRequested: true });
  await f.goalState('paused');
  await f.observe('completed');
  await f.reopen();
  await f.resume();
  assert.equal((await f.turns()).length, 1);
  await f.goalState('active');
  await f.resume();
  await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
  assert.equal(f.submissions[1].source, 'user');
  assert.deepEqual(f.errors, []);
});
