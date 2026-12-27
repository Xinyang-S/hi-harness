import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatClient } from '@hi-harness/client-sdk';
import { canEditRules, changedRules, saveRule } from '../dist/features/work/goal-rules.js';

const goal = {
  scope: { tenantId: 'test', accountId: 'alice', agentId: 'primary' },
  goalId: 'launch',
  state: 'paused',
  rules: ['Check timing', 'Review wording', 'Check timing'],
  revision: 5,
};
const edit = { action: 'edit', number: 2, text: '  Review wording\n📎 Confirm evidence  ' };
const remove = { action: 'delete', number: 1 };
const append = { action: 'add', text: 'Always confirm dates' };
const save = (client, change, active = () => true) =>
  saveRule(client, goal, change, active, (error) => error?.status === 401);

test('review uses full multiline text and the selected one-based number even when rules repeat', () => {
  const text = '保留原文。\n'.repeat(5000) + '<末尾>';
  assert.deepEqual(changedRules(goal, { ...edit, text }), [goal.rules[0], text, goal.rules[2]]);
  assert.deepEqual(changedRules(goal, remove), ['Review wording', 'Check timing']);
  assert.deepEqual(changedRules({ ...goal, rules: [] }, append), [append.text]);
  assert.deepEqual(changedRules({ ...goal, rules: ['Last one'] }, remove), []);
  for (const number of [0, 1.2, 4, NaN])
    assert.throws(() => changedRules(goal, { ...remove, number }));
  assert.throws(() => changedRules(goal, { ...append, text: ' \n ' }));
  for (const state of ['achieved', 'cancelled'])
    assert.equal(canEditRules({ ...goal, state }), false);
  assert.equal(canEditRules({ ...goal, state: 'active' }), true);
});

test('the SDK sends one reviewed operation and the original revision, separating delivery warnings from save failures', async () => {
  for (const [change, patch, receipt] of [
    [append, { append: true, text: append.text }, {}],
    [edit, { number: 2, text: edit.text.trim() }, { notificationWarnings: ['unconfirmed'] }],
    [remove, { number: 1, remove: true }, { notificationUnconfirmed: ['main'] }],
  ]) {
    const calls = [];
    const client = createChatClient({
      request: async (path, method = 'GET', body) => {
        calls.push([path, method, body]);
        if (method === 'GET') return goal;
        return { ...goal, revision: 6, rules: changedRules(goal, change), ...receipt };
      },
    });
    const result = await save(client, change);
    assert.equal(result.kind, change === append ? 'saved' : 'warning');
    assert.deepEqual(calls, [
      ['/v1/goals/launch', 'GET', undefined],
      ['/v1/goals/launch/rules', 'POST', { ...patch, expectedRevision: 5 }],
    ]);
  }
});

test('a stale number is never reused after deletion, a goal state change or a concurrent save', async () => {
  for (const latest of [
    { ...goal, rules: goal.rules.slice(1), revision: 6 },
    { ...goal, state: 'achieved', revision: 6 },
    { ...goal, rules: [...goal.rules].reverse().slice(1) },
  ]) {
    let writes = 0;
    const result = await save(
      {
        goal: async () => latest,
        updateGoalRule: async () => {
          writes++;
        },
      },
      edit,
    );
    assert.equal(result.kind, 'conflict');
    assert.equal(writes, 0);
  }
  const latest = { ...goal, revision: 6, rules: goal.rules.slice(1) };
  let reads = 0;
  const result = await save(
    {
      goal: async () => (reads++ ? latest : goal),
      updateGoalRule: async () => {
        throw Error('409');
      },
    },
    edit,
  );
  assert.deepEqual(result, { goal: latest, kind: 'conflict' });
});

test('a dropped response followed by a failed read can be retried without duplicating a write', async () => {
  for (const [change, method] of [
    [append, 'addGoalRule'],
    [edit, 'updateGoalRule'],
    [remove, 'deleteGoalRule'],
  ]) {
    let writes = 0,
      reads = 0,
      latest = goal;
    const client = {
      goal: async () => {
        if (++reads === 2) throw Error('offline');
        return latest;
      },
      [method]: async () => {
        writes++;
        latest = { ...goal, rules: changedRules(goal, change), revision: 6 };
        throw Error('response lost');
      },
    };
    await assert.rejects(save(client, change), /offline/);
    assert.deepEqual(await save(client, change), { goal: latest, kind: 'observed' });
    assert.equal(writes, 1);
  }
});

test('cancelled reads and mismatched goal or account data cannot trigger a write, auth errors are not replayed', async () => {
  let active = true,
    writes = 0;
  const client = {
    goal: async () => {
      active = false;
      return goal;
    },
    addGoalRule: async () => {
      writes++;
    },
  };
  assert.equal(await save(client, append, () => active), undefined);
  for (const latest of [
    { ...goal, goalId: 'other' },
    { ...goal, scope: { ...goal.scope, agentId: 'other' } },
    { ...goal, revision: 4 },
  ]) {
    await assert.rejects(save({ ...client, goal: async () => latest }, append), /Unexpected goal/);
  }
  assert.equal(writes, 0);
  let reads = 0;
  const denied = Object.assign(Error('expired'), { status: 401 });
  await assert.rejects(
    save(
      {
        goal: async () => {
          reads++;
          return goal;
        },
        addGoalRule: async () => {
          throw denied;
        },
      },
      append,
    ),
    denied,
  );
  assert.equal(reads, 1);
});
