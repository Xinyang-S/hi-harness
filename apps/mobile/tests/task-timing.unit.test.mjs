import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatClient } from '@hi-harness/client-sdk';
import { canEditTiming, saveTaskTiming, taskClock } from '../dist/features/work/task-timing.js';

const task = {
  taskId: 'task',
  goalId: 'goal',
  revision: 4,
  state: 'open',
  checkAt: '2027-02-02T06:30:27.639+00:00',
  dueAt: '2027-02-03T08:45:00+00:00',
};
const shanghai = taskClock('Asia/Shanghai');
const draft = shanghai.draft(task);
const change = shanghai.review(task, { ...draft, dueAt: '2027-02-03 16:00' });
const edited = { ...task, ...change.result, revision: 5 };
const active = () => true;
const noAuth = () => false;

test('only changed fields are sent and clearing an individual time is explicit', () => {
  assert.deepEqual(draft, { checkAt: '2027-02-02 14:30', dueAt: '2027-02-03 16:45' });
  assert.deepEqual(shanghai.review(task, draft).patch, {});
  assert.deepEqual(change.patch, {
    dueAt: { date: '2027-02-03', time: '16:00', timezone: 'Asia/Shanghai' },
  });
  assert.equal(change.result.checkAt, task.checkAt);
  assert.equal(shanghai.display(task.checkAt), '2027-02-02 14:30:27.639 +08:00');
  assert.equal(change.result.dueAt, '2027-02-03T16:00:00+08:00');
  assert.deepEqual(shanghai.review(task, { ...draft, checkAt: '' }).patch, { checkAt: null });
  assert.deepEqual(shanghai.review(task, { checkAt: '', dueAt: '' }).patch, {
    checkAt: null,
    dueAt: null,
  });
  assert.ok(shanghai.review(task, { ...draft, dueAt: '2027-02-02 14:30' }).checkAfterDue);
  for (const invalid of ['2027-02-29 08:00', '2027-03-01 24:00', '2027-03-01', 'not a date']) {
    assert.deepEqual(shanghai.review(task, { ...draft, checkAt: invalid }), { invalid: 'checkAt' });
  }
});

test('shortcuts use the captured phone zone and preserve an unchanged second occurrence of a repeated minute', () => {
  assert.equal(shanghai.shortcut('tomorrow', new Date('2026-12-31T18:00:00Z')), '2027-01-02 09:00');
  const eastern = taskClock('America/New_York');
  const repeated = { ...task, checkAt: '2026-11-01T01:15:00-05:00' };
  const current = eastern.draft(repeated);
  assert.equal(current.checkAt, '2026-11-01 01:15');
  assert.equal(eastern.display(repeated.checkAt), '2026-11-01 01:15 -05:00');
  assert.equal(eastern.display('2026-11-01T01:15:00-04:00'), '2026-11-01 01:15 -04:00');
  assert.equal(
    eastern.review(repeated, { ...current, dueAt: '' }).result.checkAt,
    repeated.checkAt,
  );
  assert.equal(eastern.shortcut('hour', new Date('2026-11-01T05:10:05Z')), undefined);
  assert.equal(eastern.shortcut('hour', new Date('2026-03-08T06:10:00Z')), '2026-03-08 03:10');
  assert.equal(
    eastern.review(task, { ...eastern.draft(task), dueAt: '2026-03-08 02:30' }).invalid,
    'dueAt',
  );
});

test('the SDK sends a narrow conditional patch and distinguishes unconfirmed notifications', async () => {
  const calls = [];
  const client = createChatClient({
    request: async (path, method, body) => {
      calls.push({ path, method, body });
      return { ...edited, notificationUnconfirmed: ['goal'] };
    },
  });
  const result = await saveTaskTiming(client, task, change, active, noAuth);
  assert.equal(result.kind, 'saved');
  assert.equal(result.warning, true);
  assert.deepEqual(calls, [
    {
      path: '/v1/goals/goal/tasks',
      method: 'POST',
      body: {
        action: 'update',
        taskId: task.taskId,
        expectedRevision: 4,
        patch: change.patch,
      },
    },
  ]);
});

test('a lost response and a competing edit both trigger one read and no automatic second write', async () => {
  let writes = 0,
    reads = 0;
  let newest = { ...edited, dueAt: '2027-02-03T08:00:00Z' };
  const client = {
    updateTask: async () => {
      writes++;
      throw Error('interrupted');
    },
    task: async () => {
      reads++;
      return newest;
    },
  };
  assert.equal((await saveTaskTiming(client, task, change, active, noAuth)).kind, 'observed');
  newest = { ...task, revision: 5, title: 'Edited on desktop' };
  assert.deepEqual(await saveTaskTiming(client, task, change, active, noAuth), {
    kind: 'conflict',
    task: newest,
  });
  newest = { ...edited, goalId: 'other' };
  await assert.rejects(saveTaskTiming(client, task, change, active, noAuth), /interrupted/);
  await assert.rejects(
    saveTaskTiming(client, task, change, active, () => true),
    /interrupted/,
  );
  assert.deepEqual([writes, reads], [4, 3]);
});

test('closed, pending and conversation tasks stay read-only and switching assistants invalidates pending writes', async () => {
  for (const item of [
    { ...task, goalId: null },
    { ...task, state: 'awaiting_confirmation' },
    { ...task, state: 'done' },
    { ...task, state: 'closed' },
  ])
    assert.equal(canEditTiming(item), false);
  assert.ok(canEditTiming({ ...task, state: 'in_progress' }));
  let calls = 0;
  let current = true;
  const client = {
    updateTask: async () => {
      calls++;
      current = false;
      return edited;
    },
    task: async () => assert.fail('stale client'),
  };
  assert.equal(
    (await saveTaskTiming(client, task, change, () => current, noAuth)).kind,
    'inactive',
  );
  assert.equal(
    (await saveTaskTiming(client, task, change, () => current, noAuth)).kind,
    'inactive',
  );
  assert.equal(calls, 1);
});
