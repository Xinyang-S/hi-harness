import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openSqliteStorage } from '../../../plugins/storage/sqlite/dist/index.js';
import { createBackgroundBudgetService, createModelUsageService } from '@hi-harness/model-usage';

const context = {
  scope: { tenantId: 't', accountId: 'a', agentId: 'g' },
  principalId: 'a',
  requestId: 'r',
  traceId: 'r',
};
async function fixture(t, at = '2026-11-25T00:00:00Z', timezone = 'Asia/Shanghai') {
  const root = await mkdtemp(join(tmpdir(), 'hh-background-budget-'));
  let storage = await openSqliteStorage({ dataRoot: root });
  let clock = Date.parse(at);
  const create = () =>
    createBackgroundBudgetService({
      storage,
      usage: storage.stats.usage,
      now: () => clock,
      defaultTimezone: timezone,
    });
  let budget = create();
  let sequence = 0;
  t.after(async () => {
    await storage.close();
    await rm(root, { recursive: true, force: true });
  });
  return {
    get budget() {
      return budget;
    },
    get storage() {
      return storage;
    },
    setTime(at) {
      clock = typeof at === 'number' ? at : Date.parse(at);
    },
    create,
    async record(tokens, options = {}) {
      const usage = createModelUsageService({
        store: storage.stats.usage,
        onError: assert.fail,
      });
      await usage.record(options.context ?? context, {
        id: options.id ?? String(++sequence),
        scenario: 'goal_chat',
        source: options.source ?? 'background',
        sessionId: 's',
        title: 'fixture',
        sequence: options.sequence ?? 1,
        occurredAt: options.at ?? new Date(clock).toISOString(),
        ...(tokens === null
          ? {}
          : { usage: { inputTokens: tokens - 1, outputTokens: 1, cachedInputTokens: tokens - 2 } }),
      });
    },
    async restart() {
      await storage.close();
      storage = await openSqliteStorage({ dataRoot: root });
      budget = create();
    },
  };
}

test('same account shares observed totals across Agents; user/unknown and other accounts never consume budget', async (t) => {
  const f = await fixture(t);
  await f.record(20);
  const otherAgent = { ...context, scope: { ...context.scope, agentId: 'g2' } };
  await f.record(30, { context: otherAgent });
  await f.record(100, { source: 'user' });
  await f.record(200, { source: 'unknown' });
  for (const scope of [
    { ...context.scope, accountId: 'b' },
    { ...context.scope, tenantId: 'other' },
  ])
    await f.record(1_000_000_000, { context: { ...context, scope } });
  const a = await f.budget.snapshot(context);
  const b = await f.budget.snapshot(otherAgent);
  assert.deepEqual(a, b);
  assert.equal(a.usedTokens, 50);
  assert.equal(a.remainingTokens, 99_999_950);
  assert.deepEqual(a.usage.background, { calls: 2, usageCalls: 2, totalTokens: 50 });
  assert.equal(a.usage.user.totalTokens, 100);
  assert.equal(a.usage.unknown.totalTokens, 200);
});

test('08:00 cycles survive restart and charge late cumulative usage to the Run start cycle', async (t) => {
  const f = await fixture(t, '2026-11-24T23:59:00Z');
  await f.record(20, { id: 'run' });
  const before = await f.budget.snapshot(context);
  assert.equal(before.cycleStart, '2026-11-24T00:00:00.000Z');
  assert.equal(before.cycleEnd, '2026-11-25T00:00:00.000Z');
  await f.restart();
  assert.deepEqual(await f.budget.snapshot(context), before);
  f.setTime('2026-11-25T00:00:00Z');
  await f.record(100, { id: 'run', sequence: 2 });
  const after = await f.budget.snapshot(context);
  assert.equal(after.cycleStart, before.cycleEnd);
  assert.equal(after.usedTokens, 0);
  await f.record(10);
  assert.equal((await f.budget.snapshot(context)).usedTokens, 10);
});

test('concurrent patches do not lose another field and invalid settings cannot name a foreign account', async (t) => {
  const f = await fixture(t);
  const second = f.create();
  await Promise.all([
    f.budget.update(context, { limit: 200_000_000 }),
    second.update(context, { timezone: 'Europe/London' }),
  ]);
  const result = await f.budget.snapshot(context);
  assert.equal(result.limit, 200_000_000);
  assert.equal(result.pendingTimezone, 'Europe/London');
  for (const input of [
    { limit: 10 },
    { timezone: 'not/a/zone' },
    { timezone: '+08:00' },
    { accountId: 'b', limit: null },
    {},
  ])
    await assert.rejects(f.budget.update(context, input), { code: 'invalid_request' });
});

test('pause notification requires a denied admission and is claimed once per account cycle across restart and Agents', async (t) => {
  const f = await fixture(t);
  await f.record(100_000_000);
  const observed = await f.budget.snapshot(context);
  const cycle = observed.cycleStart;
  assert.equal(await f.budget.claimPauseNotification(context, cycle), false);
  assert.deepEqual(await f.budget.checkAdmission(context), {
    allowed: false,
    reason: 'background_budget_exhausted',
    budget: {
      cycleStart: cycle,
      cycleEnd: observed.cycleEnd,
      limit: 100_000_000,
      usedTokens: 100_000_000,
      observedAt: observed.observedAt,
      timezone: 'Asia/Shanghai',
    },
  });
  const otherAgent = { ...context, scope: { ...context.scope, agentId: 'other' } };
  const claims = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      f.budget.claimPauseNotification(i % 2 ? otherAgent : context, cycle),
    ),
  );
  assert.equal(claims.filter(Boolean).length, 1);
  await f.restart();
  assert.equal(await f.budget.claimPauseNotification(context, cycle), false);
  await f.budget.update(context, { limit: 200_000_000 });
  assert.equal(await f.budget.canStart(context), true);
  await f.budget.update(context, { limit: 100_000_000 });
  assert.equal(await f.budget.canStart(context), false);
  assert.equal(await f.budget.claimPauseNotification(context, cycle), false);
  f.setTime('2026-11-26T00:00:00Z');
  assert.equal((await f.budget.snapshot(context)).pausedThisCycle, false);
  await f.record(100_000_000);
  assert.equal(await f.budget.canStart(context), false);
  assert.equal(await f.budget.claimPauseNotification(context, cycle), false);
  assert.equal(
    await f.budget.claimPauseNotification(context, (await f.budget.snapshot(context)).cycleStart),
    true,
  );
});

test('a user pause holds every admission until resumed, across Agents, restarts and cycle resets', async (t) => {
  const f = await fixture(t);
  const paused = await f.budget.update(context, { paused: true });
  assert.equal(paused.pausedByUser, true);
  assert.equal(paused.allowed, true, 'the budget itself still allows background work');
  const held = { allowed: false, reason: 'background_paused_by_user' };
  const otherAgent = { ...context, scope: { ...context.scope, agentId: 'other' } };
  for (const agent of [context, otherAgent])
    assert.deepEqual(await f.budget.checkAdmission(agent), held);
  assert.equal(await f.budget.canStart(context), false);
  assert.equal(await f.budget.claimPauseNotification(context, paused.cycleStart), false);

  await f.budget.update(context, { limit: null });
  assert.deepEqual(await f.budget.checkAdmission(context), held);
  await f.budget.update(context, { limit: 100_000_000 });
  const unreadableUsage = createBackgroundBudgetService({
    storage: f.storage,
    usage: {
      async accountTotals() {
        throw new Error('usage query failed');
      },
    },
    now: () => Date.parse('2026-11-25T00:00:00Z'),
  });
  assert.deepEqual(await unreadableUsage.checkAdmission(context), held);

  await f.restart();
  f.setTime('2026-11-26T00:00:00Z');
  assert.equal((await f.budget.snapshot(context)).pausedByUser, true);
  assert.deepEqual(await f.budget.checkAdmission(context), held);
  const resumed = await f.budget.update(context, { paused: false });
  assert.equal(resumed.pausedByUser, false);
  assert.deepEqual(await f.budget.checkAdmission(context), { allowed: true });
});

test('switching to unlimited resumes admission and uses normal execution policy during a usage query failure', async (t) => {
  const f = await fixture(t);
  await f.record(100_000_000);
  assert.equal((await f.budget.checkAdmission(context)).allowed, false);

  let usageQueries = 0;
  const budget = createBackgroundBudgetService({
    storage: f.storage,
    usage: {
      async accountTotals() {
        usageQueries++;
        throw new Error('usage query failed');
      },
    },
    now: () => Date.parse('2026-11-25T00:00:00Z'),
  });
  await assert.rejects(budget.checkAdmission(context), /usage query failed/);
  assert.equal(usageQueries, 1);

  const saved = await f.budget.update(context, { limit: null });
  assert.equal(saved.usedTokens, 100_000_000);
  assert.deepEqual(await budget.checkAdmission(context), { allowed: true });
  const execution = await budget.executionPolicy(context);
  assert.equal(execution.mergeWindowMs, 60_000);
  assert.equal(execution.reminderStage, 'abundant');
  assert.equal(await budget.claimPauseNotification(context, saved.cycleStart), false);
  assert.equal(usageQueries, 1);

  await f.budget.update(context, { limit: 100_000_000 });
  await assert.rejects(budget.checkAdmission(context), /usage query failed/);
  assert.equal((await f.budget.checkAdmission(context)).allowed, false);
});

test('a time zone change keeps the old boundary and starts a shortened transition cycle', async (t) => {
  const f = await fixture(t, '2026-11-25T12:00:00Z', 'UTC');
  await f.record(60_000_000);
  const queued = await f.budget.update(context, { timezone: 'Asia/Shanghai' });
  assert.equal(queued.timezone, 'UTC');
  assert.equal(queued.pendingTimezone, 'Asia/Shanghai');
  assert.equal(queued.cycleStart, '2026-11-25T08:00:00.000Z');
  assert.equal(queued.cycleEnd, '2026-11-26T08:00:00.000Z');
  assert.equal(queued.usedTokens, 60_000_000);
  assert.equal(queued.timeProgress, 4 / 15);

  await f.restart();
  f.setTime(queued.cycleEnd);
  const transition = await f.budget.snapshot(context);
  assert.equal(transition.timezone, 'Asia/Shanghai');
  assert.equal(transition.pendingTimezone, null);
  assert.equal(transition.cycleStart, queued.cycleEnd);
  assert.equal(transition.cycleEnd, '2026-11-27T00:00:00.000Z');
  assert.equal(transition.usedTokens, 0);
  assert.equal(transition.timeProgress, 0);

  f.setTime('2026-11-26T12:00:00Z');
  await f.record(70_000_000);
  const observed = await f.budget.snapshot(context);
  assert.equal(observed.timeProgress, 4 / 7);
  assert.equal(observed.usedTokens, 70_000_000);
  assert.equal(observed.mergeLevel, 'restrained');

  f.setTime(transition.cycleEnd);
  const normal = await f.budget.snapshot(context);
  assert.equal(normal.cycleStart, transition.cycleEnd);
  assert.equal(normal.cycleEnd, '2026-11-28T00:00:00.000Z');
  assert.equal(normal.usedTokens, 0);
  assert.equal(normal.timeProgress, 0);
  assert.equal(normal.mergeLevel, 'normal');
});

test('rescheduling the reset recalculates progress without moving the cycle start or spend', async (t) => {
  const f = await fixture(t, '2026-11-25T12:00:00Z', 'UTC');
  await f.record(60_000_000);
  const observed = await f.budget.snapshot(context);
  assert.equal(observed.timeProgress, 4 / 15);
  assert.equal(observed.mergeLevel, 'conservative');

  const saved = await f.budget.update(context, { resetTime: '13:00' });
  assert.equal(saved.cycleStart, observed.cycleStart);
  assert.equal(saved.cycleEnd, '2026-11-25T13:00:00.000Z');
  assert.equal(saved.usedTokens, observed.usedTokens);
  assert.equal(saved.timeProgress, 4 / 5);

  await f.restart();
  assert.deepEqual(await f.budget.snapshot(context), saved);
  f.setTime(saved.cycleEnd);
  const next = await f.budget.snapshot(context);
  assert.equal(next.cycleStart, saved.cycleEnd);
  assert.equal(next.cycleEnd, '2026-11-26T13:00:00.000Z');
  assert.equal(next.usedTokens, 0);
  assert.equal(next.timeProgress, 0);
  assert.equal(next.mergeLevel, 'normal');
});

test('a reserve edit from another Agent takes effect during a pending usage read', async (t) => {
  const f = await fixture(t);
  const second = { ...context, scope: { ...context.scope, agentId: 'other' } };
  await f.record(95_000_000);
  const service = createBackgroundBudgetService({
    storage: f.storage,
    now: () => Date.parse('2026-11-25T00:00:00Z'),
    defaultTimezone: 'Asia/Shanghai',
    usage: {
      accountTotals: async (...args) => {
        const result = await f.storage.stats.usage.accountTotals(...args);
        await f.budget.update(second, { memoryReserve: true });
        return result;
      },
    },
  });
  assert.deepEqual(await service.checkAdmission(context, 'memory'), {
    allowed: false,
    reason: 'background_memory_deferred',
  });
  assert.deepEqual(await service.checkAdmission(context), { allowed: true });
});

test('the optional memory reserve holds only automatic memory at the exact 90% boundary', async (t) => {
  const f = await fixture(t);
  const other = { ...context, scope: { ...context.scope, agentId: 'second' } };
  const unrelated = { ...context, scope: { ...context.scope, accountId: 'different' } };
  const check = () => f.budget.checkAdmission(other, 'memory');
  const allowed = { allowed: true };
  const held = { allowed: false, reason: 'background_memory_deferred' };
  await f.record(89_999_998);
  await f.record(300_000_000, { source: 'user' });
  await f.record(300_000_000, { source: 'unknown' });
  assert.equal((await f.budget.update(context, { memoryReserve: true })).memoryDeferred, false);
  assert.deepEqual(await check(), allowed);
  await f.record(2);
  assert.deepEqual(await check(), held);
  const state = await f.budget.snapshot(context);
  assert.equal(state.memoryDeferred, true);
  assert.equal(state.allowed, true);
  assert.equal(state.pausedThisCycle, false);
  assert.equal(state.remainingTokens, 10_000_000);
  assert.equal(await f.budget.claimPauseNotification(other, state.cycleStart), false);
  assert.equal(await f.budget.canStart(other), true);
  assert.equal((await f.budget.snapshot(unrelated)).memoryReserve, false);
  await f.restart();
  assert.deepEqual(await check(), held);
  await f.budget.update(context, { paused: true });
  assert.deepEqual(await check(), { allowed: false, reason: 'background_paused_by_user' });
  assert.equal((await f.budget.snapshot(other)).memoryDeferred, false);
  await f.budget.update(context, { paused: false, limit: 200_000_000 });
  assert.deepEqual(await check(), allowed);
  await f.budget.update(context, { limit: 100_000_000 });
  assert.deepEqual(await check(), held);
  await f.record(10_000_000);
  assert.equal((await check()).reason, 'background_budget_exhausted');
  assert.equal(await f.budget.claimPauseNotification(other, state.cycleStart), true);
  assert.equal(await f.budget.claimPauseNotification(context, state.cycleStart), false);
  f.setTime(state.cycleEnd);
  assert.deepEqual(await check(), allowed);
  const reset = await f.budget.snapshot(other);
  assert.equal(reset.memoryReserve, true);
  assert.equal(reset.usedTokens, 0);
});

test('default, unlimited and missing usage stay eligible and disabling the reserve resumes work', async (t) => {
  const f = await fixture(t);
  const check = () => f.budget.checkAdmission(context, 'memory');
  await f.record(null);
  assert.equal((await f.budget.update(context, { memoryReserve: true })).usedTokens, null);
  assert.equal((await check()).allowed, true);
  await f.budget.update(context, { memoryReserve: false });
  await f.record(99_999_999);
  assert.equal((await check()).allowed, true);
  await f.budget.update(context, { memoryReserve: true, limit: null });
  assert.equal((await check()).allowed, true);
  assert.equal((await f.budget.snapshot(context)).memoryDeferred, false);
  await f.budget.update(context, { limit: 100_000_000 });
  assert.equal((await check()).allowed, false);
  await f.budget.update(context, { memoryReserve: false });
  assert.equal((await check()).allowed, true);
  await assert.rejects(f.budget.update(context, { memoryReserve: 'yes' }), {
    code: 'invalid_request',
  });
});
