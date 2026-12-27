import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Goal, Task } from '@hi-harness/contracts';
import { createChecklist, issues, parseChecklist, taskTitles, type Outcome } from './checklist.js';

const goal = { goalId: 'g', revision: 2, state: 'active' } as Goal;
const current = () => true;
function drafts() {
  const parsed = parseChecklist('- One\n  Check notes\n- Two\n- Three');
  assert.ok('entries' in parsed);
  return parsed.entries;
}

test('reads only list prose and explicit open children, leaving markup and destinations out', () => {
  const sample = [
    'Context',
    '',
    '- [x] Done',
    '  - [ ] Read [the **proposal**](https://example.org/hidden)',
    '    Check `totals` <!-- private note -->',
    '',
    '1. Plain item',
    '',
    '> - quoted',
    '',
    '~~~',
    '- code',
    '~~~',
  ].join('\r\n');
  const result = parseChecklist(sample);
  assert.deepEqual(result, {
    completed: 1,
    entries: [
      {
        title: 'Read the proposal',
        note: 'Check totals',
        worker: 'human',
        include: true,
        prerequisite: null,
      },
      { title: 'Plain item', note: '', worker: 'human', include: true, prerequisite: null },
    ],
  });
});

test('rejects empty or oversized input without silently dropping items', () => {
  assert.deepEqual(parseChecklist('- [x] All done'), { error: 'empty' });
  assert.deepEqual(parseChecklist('- test\n'.repeat(21)), { error: 'many' });
  assert.deepEqual(parseChecklist('- ' + 'a'.repeat(11999)), { error: 'long' });
});

test('normalizes repeated titles, blocks forward or unchecked prerequisites and supports renaming', () => {
  const rows = drafts();
  rows[1]!.title = ' ＯＮＥ ';
  rows[2]!.prerequisite = 0;
  const known = new Set(['three']);
  assert.deepEqual(issues(rows, known), [undefined, 'duplicate', 'exists']);
  rows[0]!.include = false;
  rows[2]!.title = 'New';
  assert.deepEqual(issues(rows, known), [undefined, undefined, 'dependency']);
  rows[1]!.prerequisite = 2;
  assert.equal(issues(rows, known)[1], 'dependency');
  rows[1]!.title = ' ';
  assert.equal(issues(rows, known)[1], 'missing');
});

test('checks every page and refuses incomplete or inconsistent title sets', async () => {
  const page = { items: [{ goalId: 'g', title: 'ONE' } as Task], version: '1', nextCursor: 'c' };
  assert.deepEqual(
    await taskTitles(
      {
        tasks: async (_, cursor) =>
          cursor ? { items: [{ goalId: 'g', title: 'TWO' } as Task], version: '1' } : page,
      },
      'g',
      current,
    ),
    new Set(['one', 'two']),
  );
  await assert.rejects(taskTitles({ tasks: async () => page }, 'g', current), /repeated_cursor/);
  await assert.rejects(
    taskTitles(
      { tasks: async (_, cursor) => (cursor ? { ...page, version: '2' } : page) },
      'g',
      current,
    ),
    /tasks_changed/,
  );
  await assert.rejects(taskTitles({ tasks: async () => page }, 'other', current), /wrong_goal/);
  let reads = 0;
  await assert.rejects(
    taskTitles({ tasks: async () => ({ ...page, nextCursor: String(++reads) }) }, 'g', current),
    /too_many_tasks/,
  );
  assert.equal(reads, 10);
});

test('fresh titles and goal revision are checked before the first write', async () => {
  let writes = 0;
  const client = {
    goal: async () => goal,
    tasks: async () => ({ items: [{ goalId: 'g', title: 'two' } as Task] }),
    createTask: async () => {
      writes++;
      throw Error('unexpected');
    },
  };
  assert.equal(await createChecklist(client, goal, drafts(), current, () => {}), 'conflict');
  assert.equal(
    await createChecklist(client, { ...goal, revision: 1 }, drafts(), current, () => {}),
    'stale',
  );
  assert.equal(writes, 0);
});

test('links an assistant task to the saved id, retains warnings and stops on an uncertain receipt', async () => {
  const rows = drafts();
  rows[1]!.worker = 'agent';
  rows[1]!.prerequisite = 0;
  const writes: unknown[] = [];
  const receipts: Outcome[] = [];
  const result = await createChecklist(
    {
      goal: async () => goal,
      tasks: async () => ({ items: [] }),
      createTask: async (goalId, input) => {
        writes.push(input);
        if (writes.length > 1) throw Error('response lost');
        return {
          ...({ goalId, taskId: 'first', ...input } as Task),
          notificationUnconfirmed: ['goal'],
        };
      },
    },
    goal,
    rows,
    current,
    (_, status) => receipts.push(status),
  );
  assert.equal(result, 'paused');
  assert.deepEqual(receipts, ['warning', 'uncertain']);
  assert.deepEqual(writes, [
    { title: 'One', description: 'Check notes', worker: 'human', dependsOn: [], doneWhen: [] },
    { title: 'Two', description: 'Two', worker: 'agent', dependsOn: ['first'], doneWhen: [] },
  ]);
});

test('changing account during a write prevents all further actions and stale receipts', async () => {
  let active = true;
  let writes = 0;
  const result = await createChecklist(
    {
      goal: async () => goal,
      tasks: async () => ({ items: [] }),
      createTask: async (goalId, input) => {
        writes++;
        active = false;
        return { goalId, taskId: 'first', ...input } as Task;
      },
    },
    goal,
    drafts(),
    () => active,
    () => assert.fail(),
  );
  assert.equal(result, 'stale');
  assert.equal(writes, 1);
});
