import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { compare } from '../compare.mjs';
import { freeze, seal } from '../core/archive.mjs';
import { discover, plan, select } from '../core/catalog.mjs';
import { root } from '../core/files.mjs';
import { score } from '../core/score.mjs';

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'eval-comparison-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// Generate independent trial and attempt IDs, as real repeated runs do.
async function record(dir, outcomes, candidate = false) {
  const selected = select(await discover(), { case: ['events.delivery'] });
  selected[0].samples = selected[0].samples.filter((s) => s.sampleId === 'payments');
  const frozen = plan(selected, outcomes.length);
  const results = frozen.execution.map(({ trialId, attemptId }, i) => {
    const { status = 'observed', receipts = 1, tokens, traceError } = outcomes[i];
    const receipt = { target: 'payments', requests: ['payments'] };
    return {
      trialId,
      attemptId,
      status,
      traceError,
      reason: 'private reason',
      elapsedMs: candidate ? 15 : 22,
      usage:
        tokens === undefined
          ? undefined
          : {
              complete: true,
              operations: [{ id: 'request', usage: { inputTokens: tokens, outputTokens: 0 } }],
            },
      observation: {
        latencyMs: candidate ? 11 : 8,
        complete: status === 'observed',
        evaluation: {
          decisions: [
            { target: { id: 'payments' }, tag: 'do' },
            { target: { id: 'reconciliation' }, tag: 'record' },
          ],
        },
        requestId: 'payments',
        deliveries: Array.from({ length: receipts }, () => receipt),
      },
    };
  });
  if (candidate) {
    frozen.execution.reverse();
    frozen.grading.reverse();
    results.reverse();
  }
  const manifest = await freeze(dir, frozen, {
    scoring: {},
    profile: candidate ? 'private profile' : undefined,
  });
  await seal(dir, results, manifest);
}

test('aligns independent rounds and surfaces regressions even when totals are unchanged', async (t) => {
  const dir = await scratch(t);
  const a = join(dir, 'base');
  const b = join(dir, 'candidate');
  await record(a, [{ tokens: 0 }, { receipts: 0 }, { receipts: 2 }, {}]);
  await record(
    b,
    [{ tokens: 4, receipts: 0 }, { tokens: 2 }, { receipts: 3 }, { traceError: 'private trace' }],
    true,
  );
  // A cached report must never be treated as scored evidence.
  await writeFile(join(a, 'report.json'), 'not JSON');
  const cli = (args) =>
    promisify(execFile)(process.execPath, [
      join(root, 'compare.mjs'),
      '--baseline',
      a,
      '--candidate',
      b,
      ...args,
    ]);
  const { stdout } = await cli(['--json']);
  assert.doesNotMatch(stdout, /private|requestId|deliveries/);
  const result = JSON.parse(stdout);
  assert.deepEqual(result.baseline.counts, result.candidate.counts);
  assert.deepEqual(result.changedSettings, ['profile']);
  assert.deepEqual(result.cases, [
    { caseId: 'events.delivery', trials: 4, regressions: 2, recoveries: 1, lostEvidence: 1 },
  ]);
  assert.deepEqual(
    result.changes.map((c) => c.round),
    [1, 2, 3, 4],
  );
  assert.equal(result.changes[0].checks[0].to, 'missed');
  assert.equal(result.changes[2].checks[0].extraDuplicates, 1);
  assert.equal(result.changes[3].candidate.traceError, true);
  assert.deepEqual(result.means.tokens, { measured: 1, baseline: 0, candidate: 4, delta: 4 });
  assert.equal(result.means.calls.delta, null);
  assert.equal(result.means.latencyMs.delta, 3);
  assert.equal(result.means.elapsedMs.delta, -7);
  assert.equal(await readFile(join(a, 'report.json'), 'utf8'), 'not JSON');
  await assert.rejects(cli(['--fail-on-regression']), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /events.delivery\/payments round 1/);
    assert.match(error.stdout, /event-delivery\/payments\/accepted  correct -> missed/);
    assert.doesNotMatch(error.stdout, /private/);
    return true;
  });
  await writeFile(join(b, 'execution.json'), '[]');
  await assert.rejects(cli([]), (error) => error.code === 2 && !error.stdout);
});

test('unknown and unexecuted trials never turn missing data into a pass, improvement or zero cost', async (t) => {
  const dir = await scratch(t);
  const a = join(dir, 'a'),
    b = join(dir, 'b');
  await record(a, [{ tokens: 4, receipts: 2 }, { status: 'not_executed' }, { status: 'unknown' }]);
  await record(b, [{ status: 'unknown', tokens: 2 }, {}, { status: 'not_executed' }], true);
  const result = compare(await score(a), await score(b));
  assert.deepEqual(result.cases, [
    { caseId: 'events.delivery', trials: 3, regressions: 0, recoveries: 0, lostEvidence: 1 },
  ]);
  assert.deepEqual(
    result.changes.map((c) => c.candidate.verdict),
    ['unknown', 'pass', 'not_executed'],
  );
  assert.equal(result.means.latencyMs.measured, 0);
  assert.equal(result.means.tokens.delta, null);
  const duplicate = result.changes[0].checks.find((c) => c.from === 'duplicate');
  assert.equal(duplicate.extraDuplicates, null);
  await assert.rejects(
    promisify(execFile)(process.execPath, [
      join(root, 'compare.mjs'),
      '--baseline',
      a,
      '--candidate',
      b,
      '--fail-on-regression',
    ]),
    (error) => error.code === 1 && /duplicate -> unknown/.test(error.stdout),
  );
});

test('rejects unequal trial sets, case definitions and changed labels before reporting a delta', async (t) => {
  const dir = join(await scratch(t), 'run');
  await record(dir, [{}, {}]);
  const baseline = await score(dir);
  const candidate = structuredClone(baseline);
  assert.deepEqual(compare(baseline, candidate).changes, []);
  const testRows = (...trials) => compare(baseline, { ...candidate, trials });
  const [first, second] = candidate.trials;
  assert.throws(() => testRows(), /empty run/);
  assert.throws(() => testRows(first), /Trial count changed/);
  assert.throws(() => testRows(first, first), /Duplicate trial/);
  assert.throws(() => testRows(first, { ...second, round: 3 }), /Missing candidate trial/);
  assert.throws(() => testRows(first, { ...second, sampleId: 'other' }), /Missing candidate trial/);
  assert.throws(() => testRows(first, { ...second, definitionHash: 'different' }), /Case changed/);
  second.checks[0].expected = !second.checks[0].expected;
  assert.throws(() => testRows(first, second), /Check definition changed/);
});
