import assert from 'node:assert/strict';
import test from 'node:test';
import { mutedTaskPage } from './muted-task-page.js';

test('task mute management isolates task keys and pages only distinct addressable IDs', () => {
  const keys = ['event:other', 'goal:task', 'task:a', 'task:a', 'task:', 'task:/unknown', 'task:b'];
  assert.deepEqual(mutedTaskPage(keys, 0), { ids: ['a', 'b'], index: 0, pages: 1, total: 2 });
  assert.deepEqual(mutedTaskPage(['goal:x'], 0), { ids: [], index: 0, pages: 0, total: 0 });
});
test('the final mute page moves back when its last task is restored', () => {
  const keys = Array.from({ length: 6 }, (_, i) => 'task:t' + i);
  assert.deepEqual(mutedTaskPage(keys, 1), { ids: ['t5'], index: 1, pages: 2, total: 6 });
  const firstPage = mutedTaskPage(keys.slice(0, 5), 1);
  assert.equal(firstPage.index, 0);
  assert.equal(firstPage.ids.length, 5);
});
