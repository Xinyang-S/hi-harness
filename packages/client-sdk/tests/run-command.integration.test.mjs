import { execFile } from 'node:child_process';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';
import { runCommand, toolReceipts } from '../dist/run-command.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const hidden = 'Do not print this';
const when = (second) => '2026-12-20T09:00:' + String(second).padStart(2, '0') + '.000Z';
const base = {
  runId: 'run-1',
  status: 'succeeded',
  startedAt: when(0),
  endedAt: when(9),
  sessionId: hidden,
  trigger: { kind: 'event', summary: hidden, sourceId: hidden },
};
const call = (callId, name = 'read') => ({ type: 'tool_call', name, callId, arguments: hidden });
const result = (callId, isError = false, name = 'read') => ({
  type: 'tool_result',
  name,
  callId,
  isError,
  content: hidden,
  result: { output: hidden },
});
const msg = (seq, part, time = when(seq)) => ({
  seq,
  createdAt: time,
  content: [part],
  origin: { id: hidden },
});
const first = 'private-call-id';
const run = {
  ...base,
  conversationId: 'chat',
  messages: [
    msg(1, { type: 'text', text: hidden }),
    msg(2, call(first)),
    msg(3, call('b', 'write')),
    msg(4, result('b', true, 'write')),
    msg(5, result(first)),
    msg(6, call('c')),
    msg(7, result('unexpected')),
    msg(8, call('d')),
    msg(9, result('d', false, 'different')),
  ],
};

test('offline help includes both commands and the existing usage', async () => {
  const { stdout, stderr } = await execute(process.execPath, [cli, 'run', '--help'], {
    env: { ...process.env, HH_API_TOKEN: '', HH_URL: '' },
    timeout: 12000,
  });
  assert.equal(stderr, '');
  assert.match(stdout, /hh chat send --text TEXT/);
  assert.match(stdout, /hh run list --conversation ID \[--before-seq N\]/);
  assert.match(stdout, /hh run tools --conversation ID --run ID \[--tool NAME\] \[--issues-only\]/);
});

async function serve(t, expected) {
  const requests = [...expected];
  const server = createServer((req, res) => {
    const [url, body, status = 200] = requests.shift() ?? [];
    assert.equal(req.method, 'GET');
    assert.equal(req.url, url);
    assert.equal(req.headers.authorization, 'Bearer test-token');
    assert.equal(req.headers['x-agent-id'], 'assistant');
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.equal(requests.length, 0);
  });
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_AGENT_ID: 'assistant',
    HH_API_TOKEN: 'test-token',
  };
  return async (command, ...args) => {
    const { stdout, stderr } = await execute(
      process.execPath,
      [cli, 'run', command, '--conversation', 'chat', ...args],
      { env, timeout: 12000 },
    );
    assert.equal(stderr, '');
    assert.doesNotMatch(stdout, /Do not print this|private-call-id|test-token/);
    return JSON.parse(stdout);
  };
}

test('list requests only a local page and returns a message cursor even across hidden rows', async (t) => {
  const page = {
    conversationId: 'chat',
    messages: [{ text: hidden }],
    events: [{ input: hidden }],
    runs: [{ ...base, toolCalls: 4, failedToolCalls: 1 }],
  };
  const request = await serve(t, [
    [
      '/v1/chat/conversations/chat?limit=100&paged=1&source=conversation',
      { ...page, hasEarlier: true, messageWindow: { firstSeq: 27, lastSeq: 126 } },
    ],
    [
      '/v1/chat/conversations/chat?limit=100&beforeSeq=27&paged=1&source=conversation',
      { ...page, runs: [] },
    ],
  ]);
  const list = await request('list');
  assert.deepEqual(list, {
    conversationId: 'chat',
    messageLimit: 100,
    nextBeforeSeq: 27,
    runs: [
      {
        runId: 'run-1',
        status: 'succeeded',
        trigger: 'event',
        startedAt: when(0),
        endedAt: when(9),
        toolCalls: 4,
        errorResults: 1,
      },
    ],
  });
  assert.equal(
    (await request('list', '--before-seq', String(list.nextBeforeSeq))).nextBeforeSeq,
    null,
  );
});

test('the CLI pairs parallel calls before filtering and paging without exposing message data', async (t) => {
  const endpoint = '/v1/chat/conversations/chat/runs/run-1';
  const request = await serve(t, [
    [endpoint, run],
    [endpoint, run],
    [endpoint, run],
  ]);
  const report = await request('tools', '--run', 'run-1');
  assert.deepEqual(report.totals, {
    calls: 4,
    results: 4,
    unmatchedResults: 2,
    success: 1,
    error: 1,
    noResult: 1,
    ambiguous: 1,
  });
  assert.deepEqual(
    report.steps.map((s) => [s.step, s.tool, s.outcome, s.callSeq, s.resultSeq, s.elapsedMs]),
    [
      [1, 'read', 'success', 2, 5, 3000],
      [2, 'write', 'error', 3, 4, 1000],
      [3, 'read', 'noResult', 6, null, null],
      [4, 'read', 'ambiguous', 8, null, null],
    ],
  );
  const args = ['--run', 'run-1', '--issues-only', '--limit', '2'];
  const firstPage = await request('tools', ...args);
  const secondPage = await request('tools', ...args, '--offset', String(firstPage.nextOffset));
  assert.equal(firstPage.matching, 3);
  assert.equal(secondPage.nextOffset, null);
  assert.deepEqual([...firstPage.steps, ...secondPage.steps], report.steps.slice(1));
  assert.deepEqual(secondPage.totals, report.totals);
});

test('an exact tool filter retains run totals and distinguishes live calls from failed receipts', async () => {
  const reader = () => ({
    run: async () => ({ ...run, status: 'awaiting_approval', endedAt: undefined }),
  });
  const report = await runCommand(
    'tools',
    ['--conversation', 'chat', '--run', 'run-1', '--tool', 'read', '--issues-only'],
    reader,
  );
  assert.equal(report.status, 'awaiting_approval');
  assert.equal(report.endedAt, null);
  assert.equal(report.matching, 2);
  assert.deepEqual(
    report.steps.map((s) => s.outcome),
    ['noResult', 'ambiguous'],
  );
  assert.equal(report.totals.error, 1);
  const exact = await runCommand(
    'tools',
    ['--conversation', 'chat', '--run', 'run-1', '--tool', 're'],
    reader,
  );
  assert.equal(exact.matching, 0);
  await assert.rejects(
    runCommand('tools', ['--conversation', 'chat', '--run', 'run-1', '--tool', '../bad'], reader),
    /Invalid run arguments/,
  );
});

test('duplicate, inverted, unmatched and incomplete records never create a successful receipt', () => {
  const { steps, totals } = toolReceipts({
    messages: [
      call('again'),
      call('again'),
      result('again'),
      call('dup-result'),
      result('dup-result'),
      result('dup-result'),
      result('before'),
      call('before'),
      result('orphan'),
      call('missing'),
    ].map((p, i) => msg(i + 1, p)),
  });
  assert.deepEqual(
    steps.map((s) => s.outcome),
    ['ambiguous', 'ambiguous', 'ambiguous', 'ambiguous', 'noResult'],
  );
  assert.equal(totals.unmatchedResults, 5);
  assert.equal(totals.error, 0);
  assert.equal(totals.success, 0);
});

test('suppress unsafe tool labels and unknown elapsed times without dropping confirmed results', () => {
  const unsafe = '\u001b[0m path/to/file';
  const { steps } = toolReceipts({
    messages: [
      msg(1, call('a', unsafe)),
      msg(2, result('a', false, unsafe), when(0)),
      msg(3, call('b', 'mcp__local__skill'), 'unknown'),
      msg(4, result('b', true, 'mcp__local__skill')),
      msg(5, call('c')),
      msg(6, result('c'), when(5)),
    ],
  });
  assert.deepEqual(
    steps.map((s) => [s.tool, s.outcome, s.elapsedMs]),
    [
      [null, 'success', null],
      ['mcp__local__skill', 'error', null],
      ['read', 'success', 0],
    ],
  );
  assert.equal(toolReceipts({ messages: [] }).steps.length, 0);
});

test('reject invalid options, wrong run identity and stalled page cursors without disclosing values', async (t) => {
  let connected = false;
  for (const args of [
    ['list', '--conversation', '..'],
    ['list', '--conversation', 'chat', '--before-seq', '0'],
    ['list', '--conversation', 'chat', '--run', 'run-1'],
    ['list', '--conversation', 'chat', '--conversation', 'other'],
    ['tools', '--conversation', 'chat'],
    ['tools', '--conversation', 'chat', '--run', '../other'],
    ['tools', '--conversation', 'chat', '--run', 'run-1', '--limit', '101'],
    ['tools', '--conversation', 'chat', '--run', 'run-1', '--offset', '-1'],
    ['tools', '--conversation', 'chat', '--run', 'run-1', '--before-seq', '4'],
  ])
    await assert.rejects(
      runCommand(args[0], args.slice(1), () => {
        connected = true;
      }),
      /Invalid run arguments/,
    );
  assert.equal(connected, false);
  const endpoint = '/v1/chat/conversations/chat/runs/run-1';
  const request = await serve(t, [
    [endpoint, { ...run, conversationId: 'other' }],
    [endpoint, { ...run, runId: 'other' }],
    [endpoint, { error: { message: hidden, code: hidden, requestId: hidden } }, 403],
    [
      '/v1/chat/conversations/chat?limit=100&beforeSeq=10&paged=1&source=conversation',
      { conversationId: 'chat', runs: [], messageWindow: { firstSeq: 10 }, hasEarlier: true },
    ],
  ]);
  const reject = (pattern) => (error) =>
    !error.stdout && pattern.test(error.stderr) && !error.stderr.includes(hidden);
  for (let i = 0; i < 2; i++)
    await assert.rejects(request('tools', '--run', 'run-1'), reject(/inconsistent/));
  await assert.rejects(request('tools', '--run', 'run-1'), reject(/HTTP 403/));
  await assert.rejects(request('list', '--before-seq', '10'), reject(/inconsistent/));
});

test('reject records with missing outcomes or non-increasing ledger positions', () => {
  for (const messages of [
    [msg(2, call('a')), msg(1, result('a'))],
    [msg(1, { ...result('x'), isError: undefined })],
    [msg(1, call(''))],
  ]) {
    assert.throws(() => toolReceipts({ messages }), /inconsistent/);
  }
});
