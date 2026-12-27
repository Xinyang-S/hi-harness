import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDestinations,
  taskDefinition,
  reviewTask,
  failureKind,
} from '../dist/features/chat/message-task.js';

const goal = { goalId: 'release', revision: 8, state: 'active', title: 'Release' };
const draft = {
  worker: 'human',
  title: 'Review ',
  description: ' Test\n\nA  ',
  criteria: '  Tests pass\r\n \n评审通过',
};

test('destination pages are bounded and exclude closed or paused goals', async () => {
  const client = {
    goals: async (cursor, limit) => {
      assert.equal(limit, 20);
      return {
        items: cursor
          ? [goal]
          : [
              { ...goal, state: 'paused' },
              { ...goal, state: 'cancelled' },
            ],
        nextCursor: cursor ? undefined : 'older',
      };
    },
  };
  const first = await getDestinations(client, []);
  assert.deepEqual(first.items, []);
  assert.equal(first.next, 'older');
  const last = await getDestinations(client, [first.next]);
  assert.deepEqual(last.items, [goal]);
  assert.equal(last.next, undefined);
  await assert.rejects(
    getDestinations({ goals: async () => ({ items: [], nextCursor: 'older' }) }, ['older']),
    /Repeated/,
  );
});
test('a handoff needs an active goal, an explicit worker, a name and reviewed text', () => {
  for (const invalid of [{ title: ' ' }, { description: '\n' }, { worker: undefined }])
    assert.equal(reviewTask(goal, { ...draft, ...invalid }, 'k'), null);
  assert.equal(taskDefinition({ ...goal, state: 'paused' }, draft), null);
  const long = 'x'.repeat(50000) + 'tail';
  const input = taskDefinition(goal, {
    ...draft,
    worker: 'agent',
    description: long,
    criteria: '',
  });
  assert.equal(input.description, long);
  assert.equal(input.worker, 'agent');
  assert.deepEqual(input.doneWhen, []);
});
test('review only sends edited task fields and retries a lost acknowledgement with the same key', async () => {
  const review = reviewTask(
    goal,
    { ...draft, quote: 'secret', attachments: ['private.pdf'], messageId: 'raw' },
    'key',
  );
  const writes = [];
  let fail;
  const client = {
    createTask: async (goalId, input) => {
      writes.push({ goalId, input });
      if (writes.length === 1)
        return new Promise((_, reject) => {
          fail = reject;
        });
      return { goalId, taskId: 't', title: 'Review', replayed: true };
    },
  };
  assert.equal(writes.length, 0);
  const pending = review.submit(client);
  await Promise.all(Array.from({ length: 20 }, () => review.submit(client)));
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], {
    goalId: 'release',
    input: {
      worker: 'human',
      title: 'Review',
      description: 'Test\n\nA',
      doneWhen: ['Tests pass', '评审通过'],
      dependsOn: [],
      fromMessage: { clientRequestId: 'key', goalRevision: 8 },
    },
  });
  fail(new Error('lost receipt'));
  await assert.rejects(pending, /lost/);
  assert.equal(review.pending, false);
  assert.deepEqual(await review.submit(client), { id: 't', title: 'Review', checkDelivery: true });
  assert.deepEqual(writes[1], writes[0]);
});
test('a wrong destination never opens a task and partial delivery remains visible', async () => {
  const review = reviewTask(goal, draft, 'key');
  await assert.rejects(
    review.submit({ createTask: async () => ({ taskId: 't', goalId: 'another' }) }),
    /receipt/,
  );
  const saved = await review.submit({
    createTask: async (goalId) => ({
      taskId: 't',
      goalId,
      title: 'Review',
      notificationUnconfirmed: ['main'],
    }),
  });
  assert.equal(saved.checkDelivery, true);
  assert.equal(failureKind({ status: 409 }), 'conflict');
  assert.equal(failureKind({ status: 404 }), 'conflict');
  assert.equal(failureKind({ status: 400 }), 'rejected');
  assert.equal(failureKind(new Error('offline')), 'unknown');
});
