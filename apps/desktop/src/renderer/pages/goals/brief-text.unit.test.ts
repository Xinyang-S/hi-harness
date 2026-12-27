import assert from 'node:assert/strict';
import test from 'node:test';
import type { Task, GoalUpdateV2FeedItem } from '@hi-harness/contracts';
import { t } from '../../i18n/locale.js';
import { readBrief, prepareBrief, briefRows } from './brief-text.js';

const asOf = new Date(2026, 2, 11, 12);
const task: Task = {
  taskId: 'a',
  title: 'Read draft',
  description: 'Sensitive task notes',
  conversationId: null,
  goalId: 'g',
  revision: 3,
  state: 'open',
  worker: 'human',
  blockedBy: ['private-id'],
  dependsOn: ['private-id'],
  doneWhen: ['Sensitive criteria'],
  dueAt: asOf.toISOString(),
  checkAt: null,
  createdAt: asOf.toISOString(),
  updatedAt: asOf.toISOString(),
};
const update: GoalUpdateV2FeedItem = {
  updateId: 'a',
  title: 'Revised\n draft',
  preview: 'Proposal\n ready',
  publishedAt: asOf.toISOString(),
  kind: 'update',
  seq: 4,
  goalId: 'g',
  goalTitle: 'Old title',
  hasDetail: true,
  extraAttachmentCount: 1,
  emoji: '',
  cover: { url: 'private-url' },
};
function source() {
  return {
    async goal() {
      return { goalId: 'g', title: 'Current title', state: 'active' as const };
    },
    async goalUpdatesFeedV2() {
      return { items: [update], latestSeq: 4, nextCursor: 'private-cursor' };
    },
    async tasks() {
      return { items: [task] };
    },
  };
}
test('a brief projects only display fields and keeps updates and tasks with matching IDs distinct', async () => {
  const data = await readBrief(source(), 'g');
  data.asOf = asOf;
  assert.equal(data.clipped, true);
  assert.doesNotMatch(JSON.stringify(data), /private|Sensitive|Old title/);
  const rows = briefRows(data, 7);
  const selected = new Set([rows.updates[0]!.key]);
  const basic = prepareBrief(rows, selected, false);
  assert.match(basic, /Current title/);
  assert.match(basic, /Revised draft/);
  assert.doesNotMatch(basic, /Proposal|Read draft/);
  assert.match(prepareBrief(rows, selected, true), /Proposal ready/);
  selected.add(rows.tasks[0]!.key);
  const full = prepareBrief(rows, selected, true);
  assert.match(full, /Read draft/);
  assert.ok(full.includes(t('desktop.brief.blocked', { count: 1 })));
  assert.doesNotMatch(full, /private|Sensitive/);
});
test('a period uses local midnight across gaps and keeps tasks independent', async () => {
  const data = await readBrief(source(), 'g');
  data.asOf = asOf;
  const startOfWeek = new Date(2026, 2, 5);
  data.updates = [+asOf + 1, +asOf, +startOfWeek, +startOfWeek - 1].map((at, i) => ({
    ...data.updates[0]!,
    key: String(i),
    publishedAt: new Date(at).toISOString(),
  }));
  assert.deepEqual(
    briefRows(data, 1).updates.map((row) => row.key),
    ['1'],
  );
  assert.deepEqual(
    briefRows(data, 7).updates.map((row) => row.key),
    ['1', '2'],
  );
  assert.deepEqual(
    briefRows(data, 14).updates.map((row) => row.key),
    ['1', '2', '3'],
  );
  const day = briefRows(data, 1);
  assert.equal(day.tasks.length, 1);
  const text = prepareBrief(day, new Set(['3', day.tasks[0]!.key]), true);
  assert.doesNotMatch(text, /Proposal ready|Revised draft/);
  assert.ok(!text.includes(day.period));
});
test('the picker refuses a response with any unrelated goal, task or update', async () => {
  await assert.rejects(readBrief(source(), 'other'), /goal_mismatch/);
  await assert.rejects(
    readBrief({ ...source(), tasks: async () => ({ items: [{ ...task, goalId: null }] }) }, 'g'),
    /goal_mismatch/,
  );
  await assert.rejects(
    readBrief(
      {
        ...source(),
        goalUpdatesFeedV2: async () => ({ items: [{ ...update, goalId: 'other' }], latestSeq: 1 }),
      },
      'g',
    ),
    /goal_mismatch/,
  );
});
