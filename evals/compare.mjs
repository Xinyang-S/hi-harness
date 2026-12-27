// Keep comparison outside the runner's source inventory so a baseline recorded
// before this command existed can still be verified with its original scorer.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { bytes } from './core/files.mjs';
import { score } from './core/score.mjs';

function index(trials) {
  const rows = new Map();
  for (const trial of trials) {
    const { caseId, sampleId, round } = trial;
    const key = JSON.stringify([caseId, sampleId, round]);
    assert.ok(!rows.has(key), 'Duplicate trial ' + key);
    rows.set(key, trial);
  }
  assert.ok(rows.size, 'Cannot compare an empty run');
  return rows;
}

function checkOutcome(trial, check) {
  if (trial.verdict === 'not_executed') return 'not_executed';
  if (check.observed === null) return 'unknown';
  if (check.observed !== check.expected) return check.expected ? 'missed' : 'unexpected';
  return check.duplicates ? 'duplicate' : 'correct';
}

const known = (value) => value !== 'unknown' && value !== 'not_executed';

function difference(before, after) {
  const { caseId, sampleId, round, definitionHash } = before;
  const label = JSON.stringify([caseId, sampleId, round]);
  assert.ok(after, 'Missing candidate trial ' + label);
  // The catalog hashes the spec, environment, inputs, checks and bound modules.
  assert.ok(definitionHash && definitionHash === after.definitionHash, 'Case changed ' + caseId);
  assert.equal(before.checks.length, after.checks.length, 'Check count changed ' + label);
  const checks = [];
  let regression = before.verdict === 'pass' && after.verdict === 'fail';
  let lostEvidence = known(before.verdict) && !known(after.verdict);
  for (const [i, check] of before.checks.entries()) {
    const next = after.checks[i];
    const { stage, unitId, predicate } = check;
    assert.ok(
      ['stage', 'unitId', 'predicate', 'expected'].every((key) => check[key] === next[key]),
      'Check definition changed ' + label,
    );
    const from = checkOutcome(before, check);
    const to = checkOutcome(after, next);
    const measured = known(from) && known(to);
    const extraDuplicates = measured ? (next.duplicates ?? 0) - (check.duplicates ?? 0) : null;
    if (from === to && !extraDuplicates) continue;
    if (known(from) && !known(to)) lostEvidence = true;
    if (measured && (from === 'correct' || extraDuplicates > 0)) regression = true;
    checks.push({ stage, unitId, predicate, from, to, extraDuplicates });
  }
  const trial = (row) => ({
    trialId: row.trialId,
    verdict: row.verdict,
    traceError: Boolean(row.traceError),
  });
  if (!before.traceError && after.traceError) lostEvidence = true;
  return {
    caseId,
    sampleId,
    round,
    baseline: trial(before),
    candidate: trial(after),
    regression,
    lostEvidence,
    checks,
  };
}

// Summarise identical pairs for each metric. An unknown measurement on one side
// disqualifies that pair for that metric only, including when the other side is 0.
function pairedMean(pairs, get) {
  let measured = 0,
    left = 0,
    right = 0;
  for (const [before, after] of pairs) {
    const a = get(before);
    const b = get(after);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    measured++;
    left += a;
    right += b;
  }
  return {
    measured,
    baseline: measured ? left / measured : null,
    candidate: measured ? right / measured : null,
    delta: measured ? (right - left) / measured : null,
  };
}

function summary(report) {
  return {
    revision: report.metadata.revision ?? null,
    dirty: report.metadata.dirty ?? null,
    counts: report.counts,
    traceErrors: report.trials.filter((t) => t.traceError).length,
  };
}

export function compare(baseline, candidate) {
  const left = index(baseline.trials);
  const right = index(candidate.trials);
  assert.equal(right.size, left.size, `Trial count changed from ${left.size} to ${right.size}`);
  const cases = new Map();
  const changes = [];
  for (const [key, before] of left) {
    const after = right.get(key);
    const row = difference(before, after);
    const { caseId, regression, lostEvidence } = row;
    if (!cases.has(caseId))
      cases.set(caseId, { caseId, trials: 0, regressions: 0, recoveries: 0, lostEvidence: 0 });
    const group = cases.get(caseId);
    group.trials++;
    if (regression) group.regressions++;
    if (before.verdict === 'fail' && after.verdict === 'pass') group.recoveries++;
    if (lostEvidence) group.lostEvidence++;
    if (
      before.verdict !== after.verdict ||
      row.checks.length ||
      row.baseline.traceError !== row.candidate.traceError
    )
      changes.push(row);
  }
  const pairs = Array.from(left, ([key, row]) => [row, right.get(key)]).filter(
    ([a, b]) => known(a.verdict) && known(b.verdict),
  );
  return {
    baseline: summary(baseline),
    candidate: summary(candidate),
    changedSettings: [
      'profile',
      'runtimeConfigHash',
      'decisionConfigHash',
      'decisionEndpointHash',
      'node',
    ].filter((key) => baseline.metadata[key] !== candidate.metadata[key]),
    trials: left.size,
    cases: [...cases.values()],
    changes,
    means: {
      tokens: pairedMean(pairs, (row) => row.cost.tokens),
      calls: pairedMean(pairs, (row) => row.cost.calls),
      elapsedMs: pairedMean(pairs, (row) => row.elapsedMs),
      latencyMs: pairedMean(pairs, (row) => row.latencyMs),
    },
  };
}

function render(result) {
  const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
  const lines = [count(result.trials, 'paired trial')];
  for (const key of ['baseline', 'candidate']) {
    const { revision, dirty, counts, traceErrors } = result[key];
    const { pass, fail, unknown, not_executed } = counts;
    lines.push(
      `${key} ${revision?.slice(0, 12) ?? 'unversioned'}${dirty ? ' (dirty)' : ''}  ${pass} pass  ${fail} fail  ${unknown} unknown  ${not_executed} skipped  ${count(traceErrors, 'trace error')}`,
    );
  }
  if (result.changedSettings.length)
    lines.push('Changed settings  ' + result.changedSettings.join(', '));
  const table = [
    ['Case', 'Trials', 'Regressions', 'Recoveries', 'Lost evidence'],
    ...result.cases.map((row) =>
      [row.caseId, row.trials, row.regressions, row.recoveries, row.lostEvidence].map(String),
    ),
  ];
  const widths = table[0].map((_, i) => Math.max(...table.map((row) => row[i].length)));
  lines.push('');
  for (const row of table)
    lines.push(
      row.map((value, i) => (i ? value.padStart(widths[i]) : value.padEnd(widths[i]))).join('  '),
    );
  lines.push('', 'Paired means');
  for (const [metric, m] of Object.entries(result.means)) {
    const value = m.measured
      ? `${m.baseline.toFixed(2)} -> ${m.candidate.toFixed(2)} (${m.delta.toFixed(2)})`
      : 'unavailable';
    lines.push(`${metric.padEnd(10)}  ${value}  n=${m.measured}`);
  }
  lines.push('', count(result.changes.length, 'changed trial'));
  for (const row of result.changes) {
    const side = (run) =>
      run.verdict + (run.traceError ? ' (trace error)' : '') + ' ' + run.trialId;
    lines.push(
      `${row.caseId}/${row.sampleId} round ${row.round}`,
      '  baseline   ' + side(row.baseline),
      '  candidate  ' + side(row.candidate),
    );
    for (const { stage, unitId, predicate, from, to, extraDuplicates } of row.checks) {
      lines.push(
        `  ${stage}/${unitId}/${predicate}  ${from} -> ${to}` +
          (extraDuplicates ? ` (duplicate delta ${extraDuplicates})` : ''),
      );
    }
  }
  return lines.join('\n') + '\n';
}

async function replay(label, dir) {
  try {
    return await score(resolve(dir));
  } catch {
    // Corrupt JSON and grader errors can contain raw observations.
    throw Error(`Cannot replay ${label}. Check it with node evals/run.mjs score --out <${label}>`);
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: {
        baseline: { type: 'string' },
        candidate: { type: 'string' },
        json: { type: 'boolean' },
        'fail-on-regression': { type: 'boolean' },
      },
    });
    assert.ok(
      values.baseline && values.candidate,
      'Use --baseline DIR --candidate DIR [--json] [--fail-on-regression]',
    );
    const result = compare(
      await replay('baseline', values.baseline),
      await replay('candidate', values.candidate),
    );
    process.stdout.write(values.json ? bytes(result) : render(result));
    if (values['fail-on-regression'] && result.changes.some((c) => c.regression || c.lostEvidence))
      process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
