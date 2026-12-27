import test from 'node:test';
import assert from 'node:assert/strict';
import { creationError, goalDefinition, reviewGoal } from '../dist/features/work/create-goal.js';
import { goalTitleLimit } from '@hi-harness/contracts/goal';

const draft = {
  title: '  Weekly report ',
  description: '  Review risks.\n\nMention blockers.  ',
  rules: '  Ask first. \r\n \t\r\n只读\n',
};
test('review validates the same title limit as the host and shows all submitted text', () => {
  const definition = goalDefinition(draft);
  assert.deepEqual(definition, {
    title: 'Weekly report',
    description: 'Review risks.\n\nMention blockers.',
    rules: ['Ask first.', '只读'],
  });
  assert.equal(goalDefinition({ ...draft, title: '   ' }), null);
  assert.equal(goalDefinition({ ...draft, description: '  \n' }), null);
  assert.equal(goalDefinition({ ...draft, title: 'x'.repeat(goalTitleLimit + 1) }), null);
  const title = 'x'.repeat(goalTitleLimit);
  assert.equal(goalDefinition({ ...draft, title }).title, title);
  assert.deepEqual(goalDefinition({ ...draft, rules: '' }).rules, []);
  const long = 'long '.repeat(10000) + 'tail';
  assert.deepEqual(goalDefinition({ ...draft, rules: long }).rules, [long]);
});

test('review is local, repeated taps do not queue requests, and manual retry uses exactly the reviewed input', async () => {
  const definition = goalDefinition(draft);
  const review = reviewGoal(definition, 'phone-1');
  definition.rules.push('Added after review');
  const writes = [];
  let disconnect;
  const client = {
    followGoal: async (input) => {
      writes.push(structuredClone(input));
      if (writes.length === 1)
        return new Promise((_, reject) => {
          disconnect = reject;
        });
      return { goalId: 'saved', kind: 'ongoing', replayed: true };
    },
  };
  assert.equal(review.busy, false);
  const pending = review.submit(client);
  assert.equal(review.busy, true);
  await Promise.all(Array.from({ length: 20 }, () => review.submit(client)));
  assert.equal(writes.length, 1);
  disconnect(new Error('connection interrupted'));
  await assert.rejects(pending, /interrupted/);
  assert.equal(review.busy, false);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], { ...goalDefinition(draft), clientRequestId: 'phone-1' });
  assert.equal((await review.submit(client)).goalId, 'saved');
  assert.deepEqual(writes, [writes[0], writes[0]]);
});

test('an incomplete acknowledgement is uncertain and keeps the retry key', async () => {
  const review = reviewGoal(goalDefinition(draft), 'phone-2');
  await assert.rejects(review.submit({ followGoal: async () => ({}) }), /receipt/);
  assert.equal(review.busy, false);
  assert.equal(review.input.clientRequestId, 'phone-2');
  for (const error of [
    undefined,
    new Error('offline'),
    { status: 500 },
    { status: 408 },
    { status: 502 },
  ])
    assert.equal(creationError(error), 'uncertain');
  assert.equal(creationError({ status: 409 }), 'conflict');
  assert.equal(creationError({ status: 400 }), 'rejected');
});
