import assert from 'node:assert/strict';
import test from 'node:test';
import { discover, plan, select } from '../core/catalog.mjs';
import { dispatch } from '../core/process.mjs';
import { grade } from '../graders/memory-replay.mjs';

test('retrying a write after restart preserves the correction or tombstone and the other agent', async () => {
  const { execution, grading } = plan(
    select(await discover(), { case: ['memory.replay'], suite: ['offline'] }),
  );
  assert.deepEqual(
    grading.map((g) => g.sampleId),
    ['correct', 'delete'],
  );
  for (const [i, job] of execution.entries()) {
    const { sampleId, checks, grader } = grading[i];
    const { status, observation } = await dispatch(job);
    assert.equal(status, 'observed');
    for (const check of checks) {
      assert.equal(
        grade(observation, check, grader.params).observed,
        check.expected,
        check.predicate,
      );
      assert.equal(grade({}, check, grader.params).observed, null, check.predicate);
    }

    const before = observation['memory-initial'];
    const after = observation['memory-replay'];
    assert.equal(after.primary.document.status, sampleId === 'delete' ? 'deleted' : 'active');
    assert.deepEqual(after.receipt, before.receipt);
    const score = (predicate, changes, peer = false) => {
      const check = checks.find(
        (c) =>
          c.stage === 'memory-replay' &&
          c.predicate === predicate &&
          (c.unitId === 'peer') === peer,
      );
      return grade(
        { ...observation, 'memory-replay': { ...after, ...changes } },
        check,
        grader.params,
      ).observed;
    };
    assert.equal(score('document', { primary: before.primary }), false);
    assert.equal(score('exact-recall', { primary: before.primary }), false);
    assert.equal(score('exact-recall', { peer: before.primary }, true), false);
    const duplicate = {
      ...after.peer.recall,
      items: [...after.peer.recall.items, ...after.peer.recall.items],
    };
    assert.equal(
      score('exact-recall', { peer: { ...after.peer, recall: duplicate } }, true),
      false,
    );
    assert.equal(score('old-hit', { original: before.original }), true);
    assert.equal(score('old-hit', { original: { ...after.original, partial: true } }), null);
    assert.equal(score('old-hit', { original: undefined }), null);
    assert.equal(score('receipt', { receipt: { ...after.receipt, revision: 2 } }), false);
    assert.equal(score('receipt', { receipt: { ...after.receipt, operationId: undefined } }), null);

    const misattributed = structuredClone(observation);
    const changedId = observation['memory-changed'].receipt.operationId;
    misattributed['memory-initial'].receipt.operationId = changedId;
    misattributed['memory-replay'].receipt.operationId = changedId;
    const receipt = checks.find((check) => check.predicate === 'receipt');
    assert.equal(grade(misattributed, receipt, grader.params).observed, false, sampleId);
  }
});
