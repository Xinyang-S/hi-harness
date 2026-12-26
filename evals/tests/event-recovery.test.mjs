import assert from 'node:assert/strict';
import test from 'node:test';
import { discover, plan, select } from '../core/catalog.mjs';
import { dispatch } from '../core/process.mjs';
import { grade } from '../graders/event-recovery.mjs';

test('only a lost acknowledgement needs an explicit replay after restarting Events', async () => {
  const { execution, grading } = plan(
    select(await discover(), { case: ['events.recovery'], suite: ['offline'] }),
  );
  assert.deepEqual(
    grading.map((g) => g.sampleId),
    ['confirmed', 'lost-ack'],
  );
  for (const [i, job] of execution.entries()) {
    const { status, observation } = await dispatch(job);
    assert.equal(status, 'observed');
    const { sampleId, checks } = grading[i];
    const lost = sampleId === 'lost-ack';
    assert.deepEqual(
      observation.attempts.map((a) => a.phase),
      lost ? ['initial', 'retry'] : ['initial'],
    );
    assert.equal(observation.final.receipt.status, lost ? 'duplicate' : 'accepted');
    for (const check of checks) {
      assert.equal(grade(observation, check).observed, check.expected, check.predicate);
      assert.equal(grade({}, check).observed, null, check.predicate);
    }
    if (lost) verifyReplayEvidence(observation, checks);
  }
});

function verifyReplayEvidence(observation, checks) {
  const check = (predicate, changes) =>
    grade(
      { ...observation, ...changes },
      checks.find((c) => c.predicate === predicate),
    );
  const [first, retry] = observation.attempts;
  const replay = (changes) => ({ attempts: [first, { ...retry, ...changes }] });

  const delivery = structuredClone(retry.delivery);
  delivery.batch.events[0].event.body.text = 'Changed';
  assert.equal(check('frozen', replay({ delivery })).observed, false);
  const restored = { ...observation.restored, deliveryId: 'different' };
  assert.equal(check('frozen', { restored }).observed, false);
  assert.equal(check('preserved', replay({ phase: 'idle' })).observed, false);
  assert.equal(check('retried', replay({ phase: 'idle' })).observed, false);
  assert.equal(check('accepted-once', replay({ status: 'accepted' })).duplicates, 1);
  const final = { status: 'accepted', receipt: { batch_id: 'other', status: 'duplicate' } };
  assert.equal(check('confirmed', { final }).observed, false);
  assert.equal(check('frozen', { restored: null }).observed, null);
  assert.equal(check('confirmed', { final: { status: 'accepted' } }).observed, null);
}
