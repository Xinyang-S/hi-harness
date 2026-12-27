import assert from 'node:assert/strict';
import test from 'node:test';
import { dataScopeKey, type Goal, type Task } from '@hi-harness/contracts';
import {
  availableTask,
  briefFields,
  briefText,
  readBrief,
  type BriefClient,
} from './task-brief.js';

const scope = { tenantId: 'tenant', accountId: 'owner', agentId: 'assistant' };
const key = dataScopeKey(scope);
const goal: Goal = {
  scope,
  goalId: 'goal-id',
  title: 'My project',
  description: 'Private goal description',
  kind: 'ongoing',
  rules: ['Show tests', 'Private rule'],
  revision: 4,
  generation: 1,
  goalSessionId: 'session',
  homeConversationId: 'home',
  ownerPrincipalId: 'user',
  state: 'active',
  domain: null,
  doneWhen: ['Private goal criteria'],
  createdAt: '',
  updatedAt: '',
};
const task: Task = {
  taskId: 'task-id',
  goalId: 'goal-id',
  conversationId: null,
  worker: 'agent',
  title: 'Audit the checklist',
  description: 'First line\r\nSecond line',
  state: 'in_progress',
  blockedBy: [],
  dependsOn: ['hidden-step'],
  doneWhen: ['Propose a rollback', 'Private task criteria'],
  checkAt: 'hidden-time',
  dueAt: '2026-12-31T15:00:00Z',
  createdAt: '',
  updatedAt: '',
  revision: 3,
};

test('task selection excludes decisions, blockers, completed work and conversation tasks', () => {
  assert.ok(availableTask(task, goal.goalId));
  assert.ok(availableTask({ ...task, state: 'open', worker: 'human' }, goal.goalId));
  const cases: Partial<Task>[] = [
    { state: 'closed' },
    { state: 'done' },
    { state: 'awaiting_confirmation' },
    { blockedBy: ['another'] },
    { goalId: 'elsewhere' },
    { goalId: null, conversationId: 'home' },
    { conversationId: 'home' },
    { title: 'a\u202e b' },
    { title: '[private](/.hh-attachments/a/b)' },
  ];
  for (const patch of cases) assert.equal(availableTask({ ...task, ...patch }, goal.goalId), false);
});

test('new text includes only the chosen task title and checked visible fields', () => {
  const source = { goal, task };
  const base = briefText(source, 'plan', new Set());
  assert.match(base, /> Audit the checklist/);
  assert.doesNotMatch(
    base,
    /Private|My project|hidden|goal-id|task-id|rollback|2026|First line|Show tests/,
  );
  const selected = new Set(['description', 'done-0', 'rule-0', 'goal', 'due', 'content']);
  const full = briefText(source, 'check', selected);
  assert.notEqual(full, briefText(source, 'plan', selected));
  for (const line of ['My project', 'Propose a rollback', 'Show tests', task.dueAt!])
    assert.ok(full.includes('> ' + line));
  assert.match(full, /> First line\n> Second line/);
  assert.doesNotMatch(full, /Private|hidden|goal-id|task-id|session/);
});

test('a forged field selection cannot add an attachment reference or invisible controls', () => {
  const source = {
    goal: { ...goal, rules: ['[report](/.hh-attachments/file.txt)', 'bad\u0000value'] },
    task: { ...task, description: 'unsafe\u202evalue' },
  };
  assert.deepEqual(
    briefFields(source)
      .filter((f) => !f.enabled)
      .map((f) => f.id),
    ['description', 'rule-0', 'rule-1'],
  );
  assert.doesNotMatch(
    briefText(source, 'plan', new Set(['rule-0', 'description', 'rule-1'])),
    /report|bad|unsafe/,
  );
});

function client(current: Partial<Goal>, latest: Partial<Task>): BriefClient {
  return {
    goal: async (id) => {
      assert.equal(id, goal.goalId);
      return { ...goal, ...current };
    },
    task: async (id) => {
      assert.equal(id, task.taskId);
      return { ...task, ...latest };
    },
    goals: async () => assert.fail(),
    tasks: async () => assert.fail(),
  };
}

test('selection and insertion must match the current assistant, revisions and task ownership', async () => {
  assert.deepEqual(await readBrief(client({}, {}), key, goal, task), { goal, task });
  const stale: [Partial<Goal>, Partial<Task>][] = [
    [{ revision: 5 }, {}],
    [{ state: 'paused' }, {}],
    [{ scope: { ...scope, agentId: 'second' } }, {}],
    [{ goalId: 'foreign' }, {}],
    [{}, { revision: 4 }],
    [{}, { worker: 'human' }],
    [{}, { blockedBy: ['missing'] }],
    [{}, { taskId: 'different' }],
    [{}, { state: 'open' }],
    [{}, { goalId: 'other' }],
    [{}, { title: 'Changed' }],
  ];
  for (const [current, latest] of stale)
    assert.equal(await readBrief(client(current, latest), key, goal, task), undefined);
  await assert.rejects(
    readBrief(
      {
        ...client({}, {}),
        task: async () => {
          throw Error('offline');
        },
      },
      key,
      goal,
      task,
    ),
    /offline/,
  );
});
