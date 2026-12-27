import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { traceSummary } from '../dist/cli-trace.js';

const owner = {
  'hh.tenant.id': 'private-tenant',
  'hh.account.id': 'private-account',
  'hh.agent.id': 'private-agent',
  'hh.principal.id': 'private-principal',
};
const run = 'harness.native.run';
const firstText = 'harness.dispatch.first_text';
const queue = 'conversation.queue.wait';

function group(traceId, operations) {
  return {
    traceId,
    spans: operations.map(([name, duration, status = 1, attributes = {}, other = {}], index) => ({
      traceId,
      spanId: 'private-span-' + index,
      name,
      duration,
      status,
      startTime: Date.now() - duration - 100,
      attributes: { ...(index ? {} : owner), ...attributes },
      ...other,
    })),
  };
}
const summary = (groups, ...args) => traceSummary(args, async () => groups);
const row = (report, stage) => report.stages.find((item) => item.stage === stage);

test('timings count successful spans, including repeated operations, without adding nested durations', async () => {
  const report = await summary(
    [
      group('a', [
        [run, 500],
        [firstText, 100],
        ['harness.tool', 120],
        ['harness.tool', 80],
      ]),
      group('b', [
        [run, 130, 2],
        [firstText, 130, 0, { 'hh.outcome': 'unknown' }],
      ]),
      group('c', [['conversation.context.compile', 10]]),
    ],
    '--slow-ms',
    '100',
  );
  assert.equal(report.traces, 3);
  assert.deepEqual(row(report, 'first-text'), {
    stage: 'first-text',
    tracesWithStage: 2,
    tracesWithoutStage: 1,
    successful: 1,
    failed: 0,
    unset: 1,
    state: 'few_samples',
    p50Ms: 100,
    p95Ms: null,
    maxMs: 100,
    atOrAboveThreshold: 1,
  });
  const tool = row(report, 'tool');
  assert.equal(tool.tracesWithStage, 1);
  assert.equal(tool.successful, 2);
  assert.equal(tool.atOrAboveThreshold, 1);
  assert.equal(row(report, 'run').failed, 1);
  assert.equal(row(report, 'run').p50Ms, 500);
  assert.equal(row(report, 'run').maxMs, 500);
});

test('empty buffers, missing parents, absent stages and unconfirmed outcomes are distinct from zero latency', async () => {
  const empty = await summary([], '--stage', 'first-text');
  assert.equal(empty.mayBePartial, true);
  assert.equal(empty.traces, 0);
  assert.equal(empty.stages.length, 1);
  assert.equal(empty.stages[0].state, 'missing');
  assert.equal(empty.stages[0].p50Ms, null);
  const report = await summary([
    group('orphan', [
      [run, 0, 1, {}, { parentId: 'evicted' }],
      [firstText, 451, 0],
    ]),
    group('failed', [[run, 234, 2]]),
  ]);
  assert.equal(report.tracesWithMissingParents, 1);
  assert.equal(row(report, 'run').p50Ms, 0);
  assert.equal(row(report, 'run').p95Ms, null);
  assert.equal(row(report, 'first-text').state, 'no_success');
  assert.equal(row(report, 'first-text').maxMs, null);
  assert.equal(row(report, 'context').tracesWithoutStage, 2);
  assert.equal(row(report, 'context').state, 'missing');
});

test('nearest rank p95 requires 20 successful measurements, irrespective of errors and unset outcomes', async () => {
  const groups = Array.from({ length: 19 }, (_, i) => group('id' + i, [[run, 19 - i]]));
  groups.push(
    group('error', [
      [run, 10000, 2],
      [run, 3000, 0],
    ]),
  );
  const before = await summary(groups, '--stage=run');
  assert.equal(before.stages[0].p95Ms, null);
  assert.equal(before.stages[0].state, 'few_samples');
  groups.unshift(group('last', [[run, 21.25]]));
  const {
    stages: [stage],
  } = await summary(groups, '--stage', 'run');
  assert.equal(stage.state, 'ok');
  assert.equal(stage.p50Ms, 10);
  assert.equal(stage.p95Ms, 19);
  assert.equal(stage.maxMs, 21.25);
});

test('only dispatch attempts contribute queue age, and the time filter uses span end times', async (t) => {
  const now = 1700000000000;
  t.mock.timers.enable({ apis: ['Date'], now });
  const report = await summary(
    [
      group('poll', [
        [queue, 30000],
        ['conversation.execution.reconcile', 1],
      ]),
      group('only-queue', [[queue, 10000]]),
      group('outside', [[run, 5, 1, {}, { startTime: now - 60006 }]]),
      group('future', [[run, 5, 1, {}, { startTime: now }]]),
      group('a', [
        [queue, 90000, 1, {}, { startTime: now - 150000 }],
        ['conversation.prepare.history', 40],
        ['conversation.context.compile', 20, 1, {}, { startTime: now - 60021 }],
      ]),
    ],
    '--since-minutes',
    '1',
  );
  assert.equal(report.traces, 1);
  assert.equal(row(report, 'queue-age').maxMs, 90000);
  assert.equal(row(report, 'history').maxMs, 40);
  assert.equal(row(report, 'context').state, 'missing');
});

test('harness filtering requires one matching observed harness, without guessing from an untagged stage', async () => {
  const codex = { 'hh.harness': 'codex' };
  const pi = { 'hh.harness': 'pi' };
  const groups = [
    group('a', [
      [run, 900, 1, codex],
      [queue, 10],
    ]),
    group('b', [
      [run, 300, 1, pi],
      [queue, 30],
    ]),
    group('mixed', [
      [run, 400, 1, pi],
      [run, 250, 1, codex],
      [queue, 40],
    ]),
    group('untagged', [
      ['conversation.prepare.history', 490],
      [queue, 50],
    ]),
  ];
  assert.equal((await summary(groups)).traces, 4);
  const report = await summary(groups, '--harness', 'codex', '--stage', 'queue-age');
  assert.equal(report.traces, 1);
  assert.equal(report.stages[0].maxMs, 10);
});

test('mixed or incomplete ownership, invalid timing data and repeated IDs fail without partial results', async () => {
  const normal = group('a', [[run, 10]]);
  for (const input of [
    {},
    [null],
    [normal, normal],
    [group('b', [[run, 20, 1, { 'hh.agent.id': 'other' }]]), normal],
    [
      group('mixed', [
        [run, 20],
        [firstText, 12, 1, { ...owner, 'hh.account.id': 'other' }],
      ]),
    ],
    [
      group('partial', [
        [run, 20],
        [firstText, 12, 1, { 'hh.tenant.id': 'private-tenant' }],
      ]),
    ],
    [group('unscoped', [[run, 12, 1, {}, { attributes: {} }]])],
    [group('wrong', [[run, 20, 1, {}, { traceId: 'private-other' }]])],
    [
      group('dup', [
        [run, 20],
        [run, 20, 1, {}, { spanId: 'private-span-0' }],
      ]),
    ],
    [group('negative', [[run, -1]])],
    [group('large', [[run, Infinity]])],
    [group('bad-status', [[run, 15, 3]])],
  ])
    await assert.rejects(summary(input), { message: 'Invalid Runtime trace snapshot' });
  await assert.rejects(
    traceSummary([], async () => [normal], 'different'),
    /Invalid Runtime trace snapshot/,
  );
});

test('unknown or duplicate options, invalid windows and thresholds never contact the Runtime', async () => {
  let reads = 0;
  for (const args of [
    ['--stage', 'missing'],
    ['--harness', 'private-harness'],
    ['--stage=run', '--stage=run'],
    ['--since-minutes=1.5'],
    ['--since-minutes', '10081'],
    ['--slow-ms=0'],
    ['--slow-ms=86400001'],
    ['--slow-ms=-3'],
    ['--private-value'],
    ['raw'],
  ]) {
    await assert.rejects(
      traceSummary(args, async () => {
        reads++;
        return [];
      }),
      (error) => {
        assert.match(error.message, /Usage: hh trace summary/);
        assert.doesNotMatch(error.message, /private-/);
        return true;
      },
    );
  }
  assert.equal(reads, 0);
});

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
async function serve(t, status, body) {
  let reads = 0;
  const server = createServer((request, response) => {
    reads++;
    assert.equal(request.method, 'GET');
    assert.equal(request.url, '/v1/debug/traces');
    assert.equal(request.headers.authorization, 'Bearer private-token');
    assert.equal(request.headers['x-agent-id'], 'private-agent');
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.equal(reads, 1);
  });
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_API_TOKEN: 'private-token',
    HH_AGENT_ID: 'private-agent',
  };
  return execute(process.execPath, [cli, 'trace', 'summary', '--slow-ms', '250'], {
    env,
    timeout: 15000,
  });
}

test('the CLI prints only fixed stage statistics, even for arbitrary names, IDs and attributes', async (t) => {
  const data = group('private-trace', [
    [
      run,
      245,
      1,
      {
        'hh.native.session.id': 'private-id',
        'native.content': 'private body',
        'hh.harness': 'private-driver',
      },
    ],
    [
      'harness.tool',
      300,
      1,
      { 'hh.tool.name': 'private-tool\u001b[2J', 'native.key': '/private/path' },
    ],
    ['harness.native.codex.private-name\u202e', 120],
  ]);
  const { stdout, stderr } = await serve(t, 200, JSON.stringify([data]));
  assert.equal(stderr, '');
  assert.doesNotMatch(stdout, /private|202e|001b/i);
  const report = JSON.parse(stdout);
  assert.equal(report.traces, 1);
  assert.equal(row(report, 'tool').atOrAboveThreshold, 1);
  assert.equal(row(report, 'run').atOrAboveThreshold, 0);
});

for (const [status, expected] of [
  [403, /access denied/],
  [404, /unavailable/],
  [500, /Could not read/],
  [200, /Could not read/],
]) {
  test(
    'trace CLI suppresses remote diagnostics and malformed responses for HTTP ' + status,
    async (t) => {
      const body =
        status === 200
          ? 'private malformed body'
          : JSON.stringify({
              error: {
                code: 'private-code',
                requestId: 'private-request',
                message: 'private details\u001b[2J',
              },
            });
      await assert.rejects(serve(t, status, body), (error) => {
        assert.equal(error.code, 1);
        assert.equal(error.stdout, '');
        assert.doesNotMatch(error.stderr, /private|001b/i);
        assert.match(error.stderr, expected);
        return true;
      });
    },
  );
}
