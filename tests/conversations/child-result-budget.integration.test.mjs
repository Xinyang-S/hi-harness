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
  const steered = [];
  let storage,
    queue,
    bridge,
    budget,
    result,
    loseReceipt = false;
  const errors = [];
  let cancellation;
  let verify;
  let running;
  let pendingRead;
  let childInput;
  let offline = false;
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
        async canSteerCurrent() {
          return true;
        },
        async steer(ctx, runId) {
          steered.push(runId);
          return { status: 'accepted' };
        },
        async cancel(ctx, runId) {
          if (cancellation) await cancellation.promise;
          return execution.cancel(ctx, runId);
        },
        async submit(ctx, request) {
          submissions.push({ trigger: request.trigger, source });
          const task =
            purpose === 'cancel-event' && request.trigger?.kind === 'event'
              ? createDebugExecution(storage, 60_000)
              : execution;
          const update = await task.submit(ctx, request);
          if (purpose === 'starting' && submissions.length === 1) {
            running = { ...update, state: 'starting' };
            return running;
          }
          if (purpose === 'pending' && submissions.length === 1) running = update;
          return update;
        },
        async reconcile(ctx, runId) {
          if (running?.runId === runId) return running;
          return execution.reconcile(ctx, runId);
        },
      },
    });
    bridge = createSubagentResults({
      storage,
      directory: join(dataRoot, 'results'),
      conversations: {
        ...queue,
        async humanInputsForRun(...args) {
          await verify?.();
          return queue.humanInputsForRun(...args);
        },
        async deliver(...args) {
          if (offline) {
            offline = false;
            throw Error('offline');
          }
          const receipt = await queue.deliver(...args);
          if (loseReceipt) {
            loseReceipt = false;
            throw Error('lost receipt');
          }
          return receipt;
        },
      },
      runtimes: {
        async readSubagentResult(_context, _profile, _child, options) {
          if (childInput) options?.onInput?.(childInput);
          if (pendingRead) {
            const read = pendingRead;
            pendingRead = undefined;
            read.started.resolve();
            return read.promise;
          }
          return result;
        },
      },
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
    assert.equal(
      (await turns())[0].state,
      purpose === 'starting'
        ? 'starting'
        : purpose === 'cancel' || purpose === 'pending'
          ? 'running'
          : 'succeeded',
    ),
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
    steered,
    isIdle: () => bridge.isIdle(),
    async confirm() {
      await queue.deliver(context, {
        conversationId,
        clientMessageId: 'confirmation',
        text: 'Confirmed',
        wake: 'now',
        userAction: 'task_confirmation',
        trigger: { kind: 'platform', sourceId: 'confirmation', summary: 'Confirmed' },
      });
    },
    childInput(id) {
      childInput = id;
    },
    childResult(nativeId) {
      result = { nativeId, status: 'completed', text: 'Findings' };
    },
    errors,
    turns,
    parentRunId,
    get budget() {
      return budget;
    },
    async redelegate(human, index = 1, messageId = 'next') {
      await budget.update(context, { limit: 200_000_000 });
      const next = { ...input, clientMessageId: messageId };
      if (human) await queue.send(context, next);
      else
        await queue.deliver(context, {
          ...next,
          wake: 'now',
          trigger: { kind: 'event', sourceId: 'timer', summary: 'Check' },
        });
      await t.waitFor(async () =>
        assert.equal(
          (await turns())[index]?.state,
          purpose === 'cancel-event' ? 'running' : 'succeeded',
        ),
      );
      await budget.update(context, { limit: 100_000_000 });
      return (await turns())[index].runId;
    },
    holdRead() {
      const read = { ...Promise.withResolvers(), started: Promise.withResolvers() };
      pendingRead = read;
      return read;
    },
    async delayRead() {
      const read = { ...Promise.withResolvers(), started: Promise.withResolvers() };
      pendingRead = read;
      const poll = bridge.resume(context);
      await read.started.promise;
      return async () => {
        read.resolve({ nativeId: 'older', status: 'completed', text: 'Earlier result' });
        await poll;
      };
    },
    finishParent() {
      running = undefined;
    },
    beforeVerification(callback) {
      verify = callback;
    },
    async cancelWhile(work) {
      cancellation = Promise.withResolvers();
      try {
        await queue.cancelTurn(context, conversationId, (await turns())[0].turnId);
        assert.equal((await turns())[0].state, 'cancelling');
        await work();
      } finally {
        cancellation.resolve();
      }
      await t.waitFor(async () => assert.equal((await turns())[0].state, 'cancelled'));
    },
    async cancel(index = 0) {
      await queue.cancelTurn(context, conversationId, (await turns())[index].turnId);
      await t.waitFor(async () => assert.equal((await turns())[index].state, 'cancelled'));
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
    async legacy(withoutStart = false) {
      await storage.transaction(context, async (tx) => {
        const collection = 'runtime-subagent-results';
        const [row] = (await tx.list(collection, { limit: 1 })).items;
        const { requestedRunId, ...value } = row.value;
        if (withoutStart) {
          delete value.start;
          delete value.deliveredStart;
        }
        assert.equal(requestedRunId, parentRunId);
        await tx.put(collection, { id: row.id, expectedRevision: row.revision, value });
      });
    },
    refuseDelivery() {
      offline = true;
    },
    clearHistory() {
      result = undefined;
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
      if (kind === 'completed' && !result)
        result = { nativeId: 'one', status: 'completed', text: 'Findings' };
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

for (const human of [true, false]) {
  test(
    'a repeated child activity ID belongs to the latest parent after restart: ' +
      (human ? 'human' : 'event'),
    async (t) => {
      const f = await fixture(t, human ? 'event' : 'main');
      await f.observe('started', { parentRunId: f.parentRunId, userRequested: !human });
      await f.reopen();
      const parentRunId = await f.redelegate(human);
      await f.observe('started', { parentRunId, userRequested: human });
      await f.observe('completed');
      await t.waitFor(async () => {
        const turn = (await f.turns())[2];
        assert.ok(turn?.state === 'succeeded' || turn?.reason === 'background_budget_exhausted');
      });
      assert.equal((await f.turns())[2].state, human ? 'succeeded' : 'queued');
      assert.equal(f.submissions.length, human ? 3 : 2);
      if (human) assert.equal(f.submissions[2].source, 'user');
    },
  );
}
test('an earlier read cannot overwrite a new delegation with the same native activity ID', async (t) => {
  const f = await fixture(t);
  await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
  const parentRunId = await f.redelegate(false);
  const release = await f.delayRead();
  try {
    await f.observe('started', { parentRunId, userRequested: false });
  } finally {
    await release();
  }
  assert.equal((await f.turns()).length, 2);
  await f.observe('completed');
  await t.waitFor(async () =>
    assert.equal((await f.turns())[2]?.reason, 'background_budget_exhausted'),
  );
});
test('a child result cannot wake a parent while cancellation is pending', async (t) => {
  const f = await fixture(t, 'cancel');
  await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
  await f.cancelWhile(() => f.observe('completed'));
  await f.reopen();
  await f.resume();
  assert.equal((await f.turns()).length, 1);
  assert.deepEqual(f.errors, []);
});

for (const ordering of ['queued', 'paused', 'verifying']) {
  test('cancelling a delegation stops its pending continuation: ' + ordering, async (t) => {
    const f = await fixture(t, 'cancel');
    await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
    if (ordering === 'paused') await f.budget.update(context, { paused: true });
    if (ordering === 'verifying') f.beforeVerification(() => f.cancel());
    await f.observe('completed');
    if (ordering !== 'verifying') {
      assert.equal((await f.turns())[1].state, 'queued');
      await f.cancel();
    }
    if (ordering === 'paused') {
      await f.reopen();
      await f.budget.update(context, { paused: false });
    }
    await f.resume();
    await t.waitFor(async () =>
      assert.ok((await f.turns())[1]?.state === 'cancelled' || f.submissions.length > 1),
    );
    await f.reopen();
    await f.resume();
    assert.equal(f.submissions.length, 1);
    assert.deepEqual(
      (await f.turns()).map((turn) => turn.state),
      ['cancelled', 'cancelled'],
    );
    assert.deepEqual(f.errors, []);
  });
}

test('a pending continuation runs once if its parent finishes normally', async (t) => {
  const f = await fixture(t, 'pending');
  await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
  await f.observe('completed');
  assert.deepEqual(
    (await f.turns()).map((turn) => turn.state),
    ['running', 'queued'],
  );
  f.finishParent();
  await f.resume();
  await t.waitFor(async () => assert.equal((await f.turns())[1].state, 'succeeded'));
  await f.reopen();
  await f.resume();
  assert.deepEqual(
    f.submissions.map((call) => call.source),
    ['user', 'user'],
  );
  assert.equal(f.submissions[1].trigger.userAction, 'subagent_result');
});

test('late results of a cancelled parent cannot steer the next confirmation', async (t) => {
  const f = await fixture(t, 'cancel');
  await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
  await f.confirm();
  assert.equal((await f.turns())[1].state, 'queued');
  f.beforeVerification(async () => {
    await f.cancel();
    await t.waitFor(async () => assert.equal((await f.turns())[1].state, 'running'));
  });
  await f.observe('completed');
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.steered, []);
  assert.equal((await f.turns())[2].state, 'queued');
});

for (const kind of ['started', 'interacted']) {
  test('reused activity ID after polling a result in the same parent: ' + kind, async (t) => {
    const f = await fixture(t);
    const owner = { parentRunId: f.parentRunId, userRequested: true };
    await f.observe(kind, owner);
    f.childResult('one');
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
    await f.observe(kind, owner);
    await f.resume();
    assert.equal((await f.turns()).length, 2);
    await f.reopen();
    f.childResult('two');
    await f.observe('completed');
    await f.observe('completed');
    await f.resume();
    await t.waitFor(async () => {
      const turn = (await f.turns())[2];
      assert.ok(turn?.state === 'succeeded' || turn?.reason === 'background_budget_exhausted');
    });
    assert.deepEqual(
      (await f.turns()).map((turn) => turn.state),
      ['succeeded', 'succeeded', 'succeeded'],
    );
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['user', 'user', 'user'],
    );
    assert.deepEqual(f.errors, []);
  });
}

for (const kind of ['started', 'interacted']) {
  test('replaying a settled ' + kind + ' does not block idle restart', async (t) => {
    const f = await fixture(t);
    const owner = { parentRunId: f.parentRunId, userRequested: true };
    await f.observe(kind, owner);
    f.childResult('one');
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
    await f.observe(kind, owner);
    await f.resume();
    assert.equal(f.isIdle(), true);
    await f.reopen();
    await f.resume();
    assert.equal(f.isIdle(), true);
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['user', 'user'],
    );
    assert.deepEqual(f.errors, []);
  });
}

for (const state of ['pending', 'starting']) {
  test('a repeated start still polls for a new native result: ' + state, async (t) => {
    const f = await fixture(t, state);
    const owner = { parentRunId: f.parentRunId, userRequested: true };
    await f.observe('started', owner);
    f.childResult('one');
    await f.resume();
    await f.observe('started', owner);
    await f.resume();
    assert.equal(f.isIdle(), false);
    f.childResult('two');
    await f.resume();
    f.finishParent();
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
    assert.equal(f.isIdle(), true);
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['user', 'user', 'user'],
    );
    assert.deepEqual(f.errors, []);
  });
}

for (const phase of ['before polling', 'receipt lost', 'delivered']) {
  test('an unbound replay cannot replace a known delegation: ' + phase, async (t) => {
    const f = await fixture(t);
    await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
    f.childResult('one');
    if (phase === 'receipt lost') f.loseReceipt();
    if (phase !== 'before polling') {
      await f.resume();
      await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
    }
    // The runtime clears its origin when the parent finishes. The same notification
    // can then arrive without a parent ID or a usage source.
    await f.observe('started');
    await f.reopen();
    await f.resume();
    await t.waitFor(async () => {
      const turn = (await f.turns())[1];
      assert.ok(turn?.state === 'succeeded' || turn?.reason === 'background_budget_exhausted');
    });
    assert.deepEqual(f.errors, phase === 'receipt lost' ? ['lost receipt'] : []);
    assert.equal(f.isIdle(), true);
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['user', 'user'],
    );
  });
}

for (const history of ['unchanged', 'unavailable', 'updated']) {
  test('a later run cannot take a saved result from the original event: ' + history, async (t) => {
    const f = await fixture(t, 'event');
    await f.observe('started', { parentRunId: f.parentRunId, userRequested: false });
    f.childResult('one');
    f.refuseDelivery();
    await f.resume();
    assert.deepEqual(f.errors, ['offline']);
    const parentRunId = await f.redelegate(true);
    await f.observe('started', { parentRunId, userRequested: true });
    if (history === 'unavailable') f.clearHistory();
    if (history === 'updated') f.childResult('two');
    await f.reopen();
    await f.resume();
    await f.resume();
    await t.waitFor(async () =>
      assert.equal((await f.turns())[2]?.reason, 'background_budget_exhausted'),
    );
    const turns = await f.turns();
    assert.equal(turns.length, history === 'updated' ? 4 : 3);
    assert.equal(f.isIdle(), true);
    assert.deepEqual(f.errors, ['offline']);
    if (history === 'updated') {
      await t.waitFor(async () => assert.equal((await f.turns())[3]?.state, 'succeeded'));
      assert.equal((await f.turns())[2]?.reason, 'background_budget_exhausted');
      await f.budget.update(context, { limit: 200_000_000 });
      await f.resume();
      await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
      assert.deepEqual(
        f.submissions.map((call) => call.source),
        ['background', 'user', 'user', 'background'],
      );
    }
  });
}

for (const lost of [false, true]) {
  test('a replay during a continuation cannot change the receipt: lost=' + lost, async (t) => {
    const f = await fixture(t);
    await f.observe('started', { parentRunId: f.parentRunId, userRequested: true });
    f.childResult('one');
    if (lost) f.loseReceipt();
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
    const parentRunId = (await f.turns())[1].runId;
    await f.observe('started', { parentRunId, userRequested: false });
    await f.reopen();
    await f.resume();
    await f.resume();
    assert.deepEqual(f.errors, lost ? ['lost receipt'] : []);
    assert.equal(f.isIdle(), true);
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['user', 'user'],
    );
  });
}

for (const kind of ['started', 'interacted']) {
  test('a distinct child activity stays pending after a late receipt: ' + kind, async (t) => {
    const f = await fixture(t);
    const origin = { parentRunId: f.parentRunId, userRequested: true };
    await f.observe('started', { ...origin, activityId: 'start-one' });
    f.childResult('one');
    f.loseReceipt();
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
    await f.observe(kind, { ...origin, activityId: 'action-two' });
    f.clearHistory();
    await f.resume();
    await f.resume();
    assert.equal(f.isIdle(), false);
    await f.reopen();
    f.childResult('two');
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
    assert.deepEqual(f.errors, ['lost receipt']);
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['user', 'user', 'user'],
    );
    assert.equal(f.isIdle(), true);
  });
}

for (const phase of ['before', 'after']) {
  test(
    'an unbound notification cannot erase the next owner ' + phase + ' the receipt',
    async (t) => {
      const f = await fixture(t);
      const owner = { parentRunId: f.parentRunId, userRequested: true };
      await f.observe('started', owner);
      f.childResult('one');
      f.loseReceipt();
      await f.resume();
      await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
      await f.observe('interacted', owner);
      if (phase === 'after') await f.resume();
      await f.observe('interacted');
      await f.reopen();
      f.childResult('two');
      await f.resume();
      await f.resume();
      await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
      assert.deepEqual(
        f.submissions.map((call) => call.source),
        ['user', 'user', 'user'],
      );
      assert.deepEqual(f.errors, ['lost receipt']);
      assert.equal(f.isIdle(), true);
    },
  );
}

for (const lost of [false, true]) {
  test(
    'replaying the start of a completed activity settles after restart: lost=' + lost,
    async (t) => {
      const f = await fixture(t);
      const owner = { parentRunId: f.parentRunId, userRequested: true };
      await f.observe('started', owner);
      if (lost) f.loseReceipt();
      await f.observe('completed');
      await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
      await f.observe('started', owner);
      if (lost) await f.observe('completed');
      await f.reopen();
      await f.resume();
      await f.resume();
      assert.equal(f.isIdle(), true);
      assert.deepEqual(f.errors, lost ? ['lost receipt'] : []);
      assert.deepEqual(
        f.submissions.map((call) => call.source),
        ['user', 'user'],
      );
    },
  );
}

for (const lost of [false, true]) {
  for (const replay of ['old start', 'next interaction']) {
    test(
      'the native identity survives a borrowed parent for ' + replay + ', lost=' + lost,
      async (t) => {
        const f = await fixture(t);
        const user = { parentRunId: f.parentRunId, userRequested: true, nativeTurnId: 'original' };
        const first = { ...user, activityId: 'start-one' };
        const second = { ...user, activityId: 'interact-two' };
        await f.observe('started', first);
        if (lost) f.loseReceipt();
        await f.observe('completed', { activityId: 'done-one' });
        await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
        await f.observe('interacted', second);
        const borrowed = { parentRunId: (await f.turns())[1].runId, userRequested: false };
        if (replay === 'old start') await f.observe('started', first);
        else await f.observe('interacted', { ...second, ...borrowed });
        f.clearHistory();
        await f.resume();
        await f.resume();
        assert.equal(f.isIdle(), false);
        await f.reopen();
        f.childResult('two');
        await f.resume();
        await t.waitFor(async () => assert.equal((await f.turns()).length, 3));
        await t.waitFor(async () => assert.equal((await f.turns())[2].state, 'succeeded'));
        assert.deepEqual(
          f.submissions.map((call) => call.source),
          ['user', 'user', 'user'],
        );
        assert.deepEqual(f.errors, lost ? ['lost receipt'] : []);
        assert.equal(f.isIdle(), true);
      },
    );
  }
}

test('a different native turn can reuse an activity ID for background work', async (t) => {
  const f = await fixture(t);
  await f.observe('started', {
    parentRunId: f.parentRunId,
    userRequested: true,
    nativeTurnId: 'first',
  });
  await f.reopen();
  const parentRunId = await f.redelegate(false);
  await f.observe('started', { parentRunId, userRequested: false, nativeTurnId: 'second' });
  await f.observe('completed');
  await t.waitFor(async () =>
    assert.equal((await f.turns())[2]?.reason, 'background_budget_exhausted'),
  );
  assert.equal(f.submissions.length, 2);
  assert.deepEqual(f.errors, []);
});

for (const pollFirst of [false, true]) {
  for (const { replay, kind, nativeTurnId } of [
    { replay: false, kind: 'completed', nativeTurnId: 'parent-turn' },
    { replay: true, kind: 'completed', nativeTurnId: 'parent-turn' },
    { replay: false, kind: 'interrupted' },
    { replay: true, kind: 'interrupted' },
  ]) {
    test(
      'a stale ' +
        kind +
        ' cannot settle a different pending interaction, poll=' +
        pollFirst +
        ', replay=' +
        replay,
      async (t) => {
        const f = await fixture(t);
        const owner = {
          parentRunId: f.parentRunId,
          userRequested: true,
          nativeTurnId,
        };
        const next = { ...owner, activityId: 'second' };
        const done = { activityId: 'done-one', nativeTurnId: owner.nativeTurnId };
        await f.observe('started', { ...owner, activityId: 'first' });
        f.childResult('one');
        if (pollFirst) await f.resume();
        else await f.observe(kind, done);
        await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
        await f.observe('interacted', next);
        await f.observe(kind, done);
        await f.resume();
        assert.equal(f.isIdle(), false);
        if (replay) await f.observe('interacted', next);
        await f.reopen();
        f.childResult('two');
        await f.observe('completed', { ...done, activityId: 'done-two' });
        await f.resume();
        await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
        assert.deepEqual(
          f.submissions.map((s) => s.source),
          ['user', 'user', 'user'],
        );
        assert.deepEqual(f.errors, []);
        assert.equal(f.isIdle(), true);
      },
    );
  }
}

test('replaying an earlier native turn after two receipts does not reactivate polling', async (t) => {
  const f = await fixture(t);
  const owner = { parentRunId: f.parentRunId, userRequested: true, nativeTurnId: 'parent-turn' };
  async function send(index) {
    await f.observe(index === 'one' ? 'started' : 'interacted', {
      ...owner,
      activityId: 'start-' + index,
    });
    await f.observe('completed', { nativeTurnId: owner.nativeTurnId, activityId: 'end-' + index });
  }
  for (const [i, id] of ['one', 'two'].entries()) {
    f.childResult(id);
    await send(id);
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[i + 1]?.state, 'succeeded'));
  }
  await f.reopen();
  await send('one');
  await f.resume();
  assert.equal(f.isIdle(), true);
  await send('two');
  await f.reopen();
  await f.resume();
  assert.equal(f.isIdle(), true);
  assert.equal((await f.turns()).length, 3);
  assert.deepEqual(f.errors, []);
});

test('a late completion from another native turn cannot retire new work on an upgraded row', async (t) => {
  const f = await fixture(t);
  const owner = { parentRunId: f.parentRunId, userRequested: true };
  await f.observe('started', owner);
  await f.observe('completed', { activityId: 'previous' });
  await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
  await f.legacy(true);
  await f.reopen();
  await f.observe('interacted', { ...owner, activityId: 'another', nativeTurnId: 'next' });
  await f.observe('completed', { activityId: 'previous', nativeTurnId: 'prior' });
  await f.resume();
  assert.equal(f.isIdle(), false);
  f.childResult('two');
  await f.observe('completed', { activityId: 'next-done', nativeTurnId: 'next' });
  await f.resume();
  await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
  assert.deepEqual(
    f.submissions.map((s) => s.source),
    ['user', 'user', 'user'],
  );
  assert.equal(f.isIdle(), true);
});

test('a replayed terminal-only receipt cannot settle a later interaction on the same turn', async (t) => {
  const f = await fixture(t);
  const done = { nativeTurnId: 'turn', activityId: 'done-one' };
  await f.observe('completed', done);
  await f.resume();
  assert.equal(f.isIdle(), true);
  await f.observe('interacted', {
    activityId: 'start-two',
    nativeTurnId: 'turn',
    parentRunId: f.parentRunId,
    userRequested: true,
  });
  await f.observe('completed', done);
  await f.resume();
  assert.equal(f.isIdle(), false);
  f.childResult('two');
  await f.observe('completed', { nativeTurnId: 'turn', activityId: 'done-two' });
  await f.resume();
  await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
  assert.equal((await f.turns())[1]?.reason, 'background_budget_exhausted');
  assert.deepEqual(
    f.submissions.map((s) => s.source),
    ['user', 'user'],
  );
  assert.equal(f.isIdle(), true);
});

test('replaying the initial and steering activities of one delivered child run stays idle', async (t) => {
  const f = await fixture(t);
  const owner = { parentRunId: f.parentRunId, userRequested: true, nativeTurnId: 'original' };
  async function sequence() {
    await f.observe('started', { ...owner, activityId: 'initial' });
    await f.observe('interacted', { ...owner, activityId: 'steer' });
    await f.observe('completed', { nativeTurnId: 'original', activityId: 'done' });
  }
  await sequence();
  await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
  await f.reopen();
  await sequence();
  await f.resume();
  assert.equal(f.isIdle(), true);
  assert.equal((await f.turns()).length, 2);
  assert.deepEqual(f.errors, []);
});

test('a late native start after its terminal-only receipt cannot strand the child', async (t) => {
  const f = await fixture(t);
  const done = { nativeTurnId: 'first', activityId: 'done' };
  await f.observe('completed', done);
  await f.resume();
  assert.equal(f.isIdle(), true);
  await f.reopen();
  await f.observe('started', {
    nativeTurnId: 'first',
    activityId: 'initial',
    userRequested: true,
    parentRunId: f.parentRunId,
  });
  await f.observe('completed', done);
  await f.resume();
  assert.equal(f.isIdle(), true);
  assert.equal((await f.turns()).length, 2);
});

for (const [kind, replayCurrent] of [
  ['started', false],
  ['interacted', false],
  ['interacted', true],
]) {
  test(
    'a pre-upgrade ' + kind + ' cannot replace the current native turn, repeated=' + replayCurrent,
    async (t) => {
      const f = await fixture(t);
      const owner = { parentRunId: f.parentRunId, userRequested: true };
      const past = { ...owner, activityId: kind === 'started' ? 'initial' : 'steer-one' };
      await f.observe('started', { ...owner, activityId: 'initial' });
      if (kind === 'interacted') await f.observe('interacted', past);
      await f.observe('completed', { activityId: 'first' });
      await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
      await f.legacy(true);
      await f.reopen();
      const current = { ...owner, nativeTurnId: 'second', activityId: 'second-input' };
      await f.observe('interacted', current);
      await f.observe(kind, { ...past, nativeTurnId: 'old' });
      await f.observe('completed', { nativeTurnId: 'old', activityId: 'first' });
      if (replayCurrent) await f.observe('interacted', current);
      await f.resume();
      assert.equal(f.isIdle(), false);
      f.childResult('two');
      await f.observe('completed', { nativeTurnId: 'second', activityId: 'last' });
      await f.resume();
      await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
      assert.deepEqual(
        f.submissions.map((s) => s.source),
        ['user', 'user', 'user'],
      );
      assert.equal(f.isIdle(), true);
    },
  );
}

for (const missingOwner of [false, true]) {
  test(
    'a delayed same-turn interaction requires a recorded owner, missing=' + missingOwner,
    async (t) => {
      const f = await fixture(t);
      const nativeTurnId = 'original';
      await f.observe('started', { parentRunId: f.parentRunId, userRequested: true, nativeTurnId });
      if (missingOwner) await f.legacy();
      await f.reopen();
      await f.redelegate(true);
      await f.observe('interacted', { nativeTurnId, activityId: 'late-input' });
      await f.reopen();
      await f.observe('completed', { nativeTurnId, activityId: 'result' });
      await f.resume();
      if (missingOwner) {
        await t.waitFor(async () =>
          assert.equal((await f.turns())[2]?.reason, 'background_budget_exhausted'),
        );
      } else {
        await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
        assert.equal(f.submissions[2].source, 'user');
      }
      assert.deepEqual(f.errors, []);
    },
  );
}

for (const [phase, nativeTurnId, lateTurnId, kind = 'interacted'] of [
  ['before', 'next', 'next'],
  ['after', 'next', 'next'],
  ['before', 'next', undefined],
  ['before', undefined, undefined],
  ['after', undefined, undefined],
  ['before', 'next', undefined, 'started'],
  ['before', undefined, undefined, 'started'],
  ['after', undefined, undefined, 'started'],
]) {
  test(
    'a delayed ' +
      kind +
      ' respects event cancellation ' +
      phase +
      ' the first receipt, turns ' +
      nativeTurnId +
      '/' +
      lateTurnId,
    async (t) => {
      const f = await fixture(t, 'cancel-event');
      await f.observe('started', {
        parentRunId: f.parentRunId,
        userRequested: true,
        nativeTurnId: 'initial',
      });
      if (kind === 'started') {
        await f.observe('interacted', {
          parentRunId: f.parentRunId,
          userRequested: true,
          nativeTurnId: 'initial',
          activityId: 'early-input',
        });
      }
      f.loseReceipt();
      await f.observe('completed', { nativeTurnId: 'initial' });
      await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
      const parentRunId = await f.redelegate(false, 2);
      await f.observe('interacted', {
        parentRunId,
        nativeTurnId,
        activityId: 'first-input',
        userRequested: false,
      });
      await f.cancel(2);
      if (phase === 'after') await f.resume();
      await f.observe(kind, {
        nativeTurnId: lateTurnId,
        activityId: kind === 'started' ? 'started' : 'late-input',
      });
      await f.reopen();
      f.childResult('two');
      await f.resume();
      await f.resume();
      assert.equal(f.isIdle(), true);
      assert.deepEqual(f.errors, ['lost receipt']);
      assert.deepEqual(
        (await f.turns()).map((turn) => turn.state),
        ['succeeded', 'succeeded', 'cancelled'],
      );
    },
  );
}

for (const nativeTurnId of ['original', undefined]) {
  test(
    'a late start cannot erase a verified interaction before the first child result, turn ' +
      nativeTurnId,
    async (t) => {
      const f = await fixture(t);
      await f.observe('interacted', {
        nativeTurnId,
        activityId: 'first-input',
        parentRunId: f.parentRunId,
        userRequested: true,
      });
      await f.reopen();
      await f.observe('started', { nativeTurnId, activityId: 'late-start' });
      await f.reopen();
      await f.observe('completed', { nativeTurnId });
      await f.resume();
      await t.waitFor(async () => {
        const turn = (await f.turns())[1];
        assert.ok(turn?.reason || turn?.state === 'succeeded');
      });
      assert.equal((await f.turns())[1].state, 'succeeded');
      assert.deepEqual(
        f.submissions.map((request) => request.source),
        ['user', 'user'],
      );
      assert.deepEqual(f.errors, []);
    },
  );
}

for (const kind of ['started', 'interacted']) {
  for (const initialTurn of [undefined, 'original']) {
    test(
      'an unversioned replay of a stable ' + kind + ' keeps its event owner, turn ' + initialTurn,
      async (t) => {
        const f = await fixture(t, 'event');
        const item = { activityId: 'original-item', activityIdKind: 'item' };
        const event = { parentRunId: f.parentRunId, userRequested: false };
        await f.observe(kind, { ...item, ...event, nativeTurnId: initialTurn });
        await f.observe('interacted', {
          ...event,
          activityId: 'steer',
          nativeTurnId: 'original',
          activityIdKind: 'item',
        });
        await f.reopen();
        const parentRunId = await f.redelegate(true);
        await f.observe(kind, { ...item, parentRunId, userRequested: true });
        await f.reopen();
        await f.observe('completed', { nativeTurnId: 'original' });
        await f.resume();
        await t.waitFor(async () => {
          const turn = (await f.turns())[2];
          assert.ok(turn?.reason || turn?.state === 'succeeded');
        });
        assert.equal((await f.turns())[2].reason, 'background_budget_exhausted');
        assert.deepEqual(
          f.submissions.map((call) => call.source),
          ['background', 'user'],
        );
        assert.deepEqual(f.errors, []);
      },
    );
  }
}

for (const activityIdKind of ['item', undefined]) {
  test('a reused item can identify a new delegation, identity=' + activityIdKind, async (t) => {
    const f = await fixture(t, 'event');
    await f.observe('started', {
      activityIdKind,
      parentRunId: f.parentRunId,
      userRequested: false,
      nativeTurnId: activityIdKind && 'first',
    });
    const parentRunId = await f.redelegate(true);
    await f.observe('started', {
      activityIdKind,
      parentRunId,
      userRequested: true,
      nativeTurnId: activityIdKind && 'second',
    });
    await f.observe('completed');
    await t.waitFor(async () => assert.equal((await f.turns())[2]?.state, 'succeeded'));
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['background', 'user', 'user'],
    );
    assert.deepEqual(f.errors, []);
  });
}

for (const kind of ['started', 'interacted']) {
  test('an unversioned stable ' + kind + ' cannot borrow a new parent after upgrade', async (t) => {
    const f = await fixture(t);
    await f.observe(kind, { parentRunId: f.parentRunId, userRequested: true });
    await f.legacy(true);
    await f.reopen();
    const parentRunId = await f.redelegate(true);
    await f.observe(kind, { activityIdKind: 'item', parentRunId, userRequested: true });
    await f.reopen();
    await f.observe('completed');
    await f.resume();
    await t.waitFor(async () => {
      const turn = (await f.turns())[2];
      assert.ok(turn?.reason || turn?.state === 'succeeded');
    });
    assert.equal((await f.turns())[2].reason, 'background_budget_exhausted');
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['user', 'user'],
    );
    assert.deepEqual(f.errors, []);
  });
}

for (const lost of [false, true]) {
  test('a reused running status can outlive its parent across restart, lost=' + lost, async (t) => {
    const f = await fixture(t);
    const running = { activityIdKind: 'status', activityId: 'running', userRequested: true };
    await f.observe('started', { ...running, parentRunId: f.parentRunId });
    if (lost) f.loseReceipt();
    await f.observe('completed');
    await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
    const parentRunId = await f.redelegate(true, 2);
    await f.observe('started', { ...running, parentRunId });
    f.clearHistory();
    await f.reopen();
    await f.resume();
    await f.resume();
    assert.equal(f.isIdle(), false);
    f.childResult('two');
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[3]?.state, 'succeeded'));
    assert.deepEqual(
      f.submissions.map((call) => call.source),
      ['user', 'user', 'user', 'user'],
    );
    assert.deepEqual(f.errors, lost ? ['lost receipt'] : []);
    assert.equal(f.isIdle(), true);
  });
}

for (const firstUser of [true, false]) {
  for (const changed of [true, false, 'unsupported']) {
    test(
      'a reused status respects native input when available, user=' +
        firstUser +
        ', changed=' +
        changed,
      async (t) => {
        const f = await fixture(t, firstUser ? 'main' : 'event');
        const item = { activityIdKind: 'status', activityId: 'running' };
        if (changed !== 'unsupported') f.childInput('first');
        await f.observe('started', {
          ...item,
          parentRunId: f.parentRunId,
          userRequested: firstUser,
        });
        await f.resume();
        const parentRunId = await f.redelegate(!firstUser);
        await f.observe('started', { ...item, parentRunId, userRequested: !firstUser });
        await f.reopen();
        if (changed === true) f.childInput('second');
        await f.observe('completed');
        await f.resume();
        await t.waitFor(async () => {
          const turn = (await f.turns())[2];
          assert.ok(turn?.reason || turn?.state === 'succeeded');
        });
        const user = changed ? !firstUser : firstUser;
        const turn = (await f.turns())[2];
        if (user) assert.equal(turn.state, 'succeeded');
        else assert.equal(turn.reason, 'background_budget_exhausted');
        assert.deepEqual(f.errors, []);
      },
    );
  }
}

for (const lost of [false, true]) {
  test('a stale idle result cannot retire a new running status, lost=' + lost, async (t) => {
    const f = await fixture(t);
    const running = { activityIdKind: 'status', activityId: 'running', userRequested: true };
    await f.observe('started', { ...running, parentRunId: f.parentRunId });
    if (lost) f.loseReceipt();
    await f.observe('completed');
    await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
    const parentRunId = await f.redelegate(true, 2);
    await f.observe('started', { ...running, parentRunId });
    await f.reopen();
    await f.resume();
    await f.resume();
    assert.equal(f.isIdle(), false);
    f.childResult('two');
    await f.resume();
    await t.waitFor(async () => assert.equal((await f.turns())[3]?.state, 'succeeded'));
    assert.deepEqual(f.errors, lost ? ['lost receipt'] : []);
    assert.equal(f.isIdle(), true);
  });
}

test('a provisional running replay with empty history can retire after a lost receipt', async (t) => {
  const f = await fixture(t);
  const running = { activityIdKind: 'status', activityId: 'running', userRequested: true };
  await f.observe('started', { ...running, parentRunId: f.parentRunId });
  f.loseReceipt();
  f.childResult('one');
  await f.resume();
  await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
  await f.observe('started', { ...running, parentRunId: (await f.turns())[1].runId });
  f.clearHistory();
  await f.reopen();
  await f.resume();
  await f.resume();
  assert.equal(f.isIdle(), true);
  assert.equal((await f.turns()).length, 2);
  assert.deepEqual(f.errors, ['lost receipt']);
});

test('an idle child history at first status cannot deliver before the start is observed', async (t) => {
  const f = await fixture(t, 'main');
  f.childInput('first');
  f.childResult('ready');
  await f.observe('started', {
    activityIdKind: 'status',
    activityId: 'running',
    parentRunId: f.parentRunId,
    userRequested: true,
  });
  assert.equal((await f.turns()).length, 1);
  await f.observe('completed');
  await f.resume();
  await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
  assert.deepEqual(f.errors, []);
});

test('a poll overlapping child input capture cannot retire a pending result', async (t) => {
  const f = await fixture(t, 'main');
  f.childInput('input');
  const capture = f.holdRead();
  const observed = f.observe('started', {
    activityIdKind: 'status',
    activityId: 'running',
    parentRunId: f.parentRunId,
    userRequested: true,
  });
  await capture.started.promise;
  const reader = f.holdRead();
  const polling = f.resume();
  await reader.started.promise;
  capture.resolve(null);
  await observed;
  f.childResult('reply');
  reader.resolve({ nativeId: 'reply', status: 'completed', text: 'Findings' });
  await polling;
  assert.equal(f.isIdle(), false);
  await f.resume();
  await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
  assert.equal((await f.turns()).length, 2);
  assert.deepEqual(f.errors, []);
});

for (const human of [false, true]) {
  test(
    'a third run replaying the second child status cannot take its result, second human=' + human,
    async (t) => {
      const f = await fixture(t, human ? 'main' : 'event');
      const item = { activityIdKind: 'status', activityId: 'running' };
      f.childInput('first');
      await f.observe('started', { ...item, parentRunId: f.parentRunId, userRequested: human });
      const second = await f.redelegate(human);
      f.childInput('second');
      await f.observe('started', { ...item, parentRunId: second, userRequested: human });
      const third = await f.redelegate(!human, 2, 'third');
      await f.observe('started', { ...item, parentRunId: third, userRequested: !human });
      await f.observe('completed');
      await f.resume();
      await t.waitFor(async () => {
        const turn = (await f.turns())[3];
        assert.ok(turn?.reason || turn?.state === 'succeeded');
      });
      const returned = (await f.turns())[3];
      if (human) assert.equal(returned.state, 'succeeded');
      else assert.equal(returned.reason, 'background_budget_exhausted');
      assert.deepEqual(f.errors, []);
    },
  );
}

for (const human of [true, false]) {
  for (const stage of ['first', 'second', 'settled']) {
    test(
      'child assignment keeps its input across a delayed status, stage=' +
        stage +
        ', user=' +
        human,
      async (t) => {
        const firstUser = stage === 'first' ? !human : stage === 'settled' || human;
        const secondUser = stage === 'settled' ? !human : human;
        const f = await fixture(t, firstUser ? 'main' : 'event');
        const status = (parentRunId, userRequested) =>
          f.observe('started', {
            activityIdKind: 'status',
            activityId: 'running',
            parentRunId,
            userRequested,
          });
        f.childInput('first');
        const firstRead = stage === 'first' ? f.holdRead() : undefined;
        const first = status(f.parentRunId, firstUser);
        if (firstRead) await firstRead.started.promise;
        else await first;
        if (stage === 'settled') {
          await f.observe('completed');
          await f.resume();
          await t.waitFor(async () => assert.equal((await f.turns())[1]?.state, 'succeeded'));
          f.clearHistory();
        }
        const next = stage === 'settled' ? 2 : 1;
        const second = await f.redelegate(secondUser, next);
        f.childInput('second');
        const secondRead = stage === 'second' ? f.holdRead() : undefined;
        const secondStatus = status(second, secondUser);
        if (firstRead) {
          // Wait behind any writes already submitted to SQLite.
          await f.turns();
          firstRead.resolve(null);
          await first;
        }
        if (secondRead) await secondRead.started.promise;
        else await secondStatus;
        if (stage !== 'first') {
          const third = await f.redelegate(!secondUser, next + 1, 'third');
          if (stage === 'settled') f.childInput('third');
          const last = status(third, !secondUser);
          await f.turns();
          secondRead?.resolve(null);
          await Promise.all([secondStatus, last]);
        }
        f.childResult('result');
        await f.observe('completed');
        await f.resume();
        const index = next + (stage === 'first' ? 1 : 2);
        await t.waitFor(async () => {
          const result = (await f.turns())[index];
          assert.ok(result?.reason || result?.state === 'succeeded');
        });
        const turns = await f.turns();
        if (human) assert.equal(turns[index].state, 'succeeded');
        else assert.equal(turns[index].reason, 'background_budget_exhausted');
        assert.equal(turns.length, index + 1);
        assert.deepEqual(f.errors, []);
      },
    );
  }
}

for (const human of [true, false]) {
  test('a poll cannot deliver ahead of a queued child status, next user=' + human, async (t) => {
    const f = await fixture(t, human ? 'event' : 'main');
    const status = (parentRunId, userRequested) =>
      f.observe('started', {
        activityIdKind: 'status',
        activityId: 'running',
        parentRunId,
        userRequested,
      });
    f.childInput('first');
    const read = f.holdRead();
    const first = status(f.parentRunId, !human);
    await read.started.promise;
    const second = await f.redelegate(human);
    f.childInput('second');
    const next = status(second, human);
    f.childResult('reply');
    const completed = f.observe('completed');
    // The timer can see the latest result while the driver still owes the
    // first read. It must not settle it using the original parent.
    let before;
    try {
      await f.resume();
      before = await f.turns();
    } finally {
      read.resolve(null);
      await Promise.all([first, next, completed]);
    }
    assert.equal(before.length, 2);
    await f.resume();
    await t.waitFor(async () => {
      const reply = (await f.turns())[2];
      if (human) assert.equal(reply?.state, 'succeeded');
      else assert.equal(reply?.reason, 'background_budget_exhausted');
    });
    assert.equal((await f.turns()).length, 3);
    assert.deepEqual(f.errors, []);
  });
}

for (const owner of ['user', 'event', 'cancelled']) {
  test('shutdown preserves accepted child statuses, next owner=' + owner, async (t) => {
    const human = owner === 'user';
    const f = await fixture(t, human ? 'event' : owner === 'cancelled' ? 'cancel-event' : 'main');
    const status = (parentRunId, userRequested) =>
      f.observe('started', {
        activityIdKind: 'status',
        activityId: 'running',
        parentRunId,
        userRequested,
      });
    f.childInput('first');
    const read = f.holdRead();
    const first = status(f.parentRunId, !human);
    await read.started.promise;
    const second = await f.redelegate(human);
    f.childInput('second');
    const next = status(second, human);
    if (owner === 'cancelled') await f.cancel(1);
    f.childResult('result');
    const terminal = f.observe('completed');
    // All notifications arrived before shutdown. Finish the first read
    // after close has stopped accepting observations.
    const restart = f.reopen();
    read.resolve(null);
    await Promise.all([first, next, terminal, restart]);
    assert.equal((await f.turns()).length, 2);
    await f.resume();
    await f.resume();
    if (owner === 'cancelled') {
      assert.equal((await f.turns()).length, 2);
    } else {
      await t.waitFor(async () => {
        const reply = (await f.turns())[2];
        assert.ok(reply?.reason || reply?.state === 'succeeded');
      });
      const turns = await f.turns();
      assert.equal(turns.length, 3);
      if (human) assert.equal(turns[2].state, 'succeeded');
      else assert.equal(turns[2].reason, 'background_budget_exhausted');
    }
    assert.deepEqual(f.errors, []);
  });
}
