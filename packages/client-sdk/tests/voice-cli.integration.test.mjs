import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const root = '/v1/notifications/voice-call';
const callId = 'vc_' + 'a1'.repeat(16);
const privateField = 'fixture-private-value';
const record = {
  callId,
  category: 'approval_pending',
  state: 'scheduled',
  triggerSource: 'policy',
  conversationId: 'chat:7',
  scheduledFor: '2026-05-18T06:02:00.000Z',
  createdAt: '2026-05-18T06:00:00.000Z',
  updatedAt: '2026-05-18T06:00:00.000Z',
  idempotencyKey: privateField,
  providerCallId: privateField,
  maskedPhoneNumber: privateField,
  reason: privateField,
  errorMessage: privateField,
};

async function fixture(t, responses) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    requests.push([req.method, req.url, Buffer.concat(body).toString()]);
    assert.equal(req.headers.authorization, 'Bearer ' + privateField);
    assert.equal(req.headers['x-agent-id'], 'cli-fixture');
    const response = responses[requests.length - 1];
    if (!response) return res.destroy();
    res.writeHead(response.error ? 503 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(response));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.equal(requests.length, responses.length);
  });
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_API_TOKEN: privateField,
    HH_AGENT_ID: 'cli-fixture',
  };
  async function run(args, expectedCode = 0) {
    const {
      code = 0,
      stdout,
      stderr,
    } = await execute(process.execPath, [cli, ...args], {
      env,
      timeout: 10000,
    }).catch((error) => error);
    assert.equal(code, expectedCode, stderr);
    assert.ok(!(stdout + stderr).includes(privateField));
    return stdout ? JSON.parse(stdout) : stderr;
  }
  return { run, requests };
}

test('status reports configuration without the destination or provider details', async (t) => {
  const events = {
    approvalPending: true,
    approvalDelayMinutes: 2,
    urgentAlert: false,
    taskAttention: true,
  };
  const settings = {
    enabled: true,
    phoneNumber: privateField,
    phoneNumberVerified: true,
    events: { ...events, extra: privateField },
    provider: { id: privateField, config: { url: privateField } },
    quietHours: {
      mode: 'custom',
      quietStart: 23,
      quietStartMinute: 5,
      quietEnd: 8,
      quietEndMinute: 30,
    },
  };
  const { run, requests } = await fixture(t, [
    settings,
    { ...settings, provider: undefined, quietHours: { ...settings.quietHours, mode: 'inherit' } },
  ]);
  assert.deepEqual(await run(['voice', 'status']), {
    enabled: true,
    phoneNumberVerified: true,
    providerSelected: true,
    events,
    quietHours: { mode: 'custom', start: '23:05', end: '08:30' },
  });
  const inherited = await run(['voice', 'status']);
  assert.deepEqual(inherited.quietHours, { mode: 'inherit' });
  assert.equal(inherited.providerSelected, false);
  assert.deepEqual(requests, Array(2).fill(['GET', root + '/settings', '']));
});

test('list defaults to active calls and preserves filters and history pagination', async (t) => {
  const { run, requests } = await fixture(t, [
    { items: [record], nextCursor: '20' },
    { items: [] },
    { items: [] },
    record,
  ]);
  const page = await run(['voice', 'list']);
  assert.equal(page.nextCursor, '20');
  assert.equal(page.items[0].canCancel, true);
  assert.equal(page.items[0].scheduledFor, record.scheduledFor);
  await run([
    'voice',
    'list',
    '--state',
    'scheduled',
    '--conversation',
    'chat:7',
    '--limit',
    '10',
    '--cursor',
    '20',
  ]);
  await run(['voice', 'list', '--state', 'all']);
  assert.deepEqual(await run(['voice', 'info', callId]), page.items[0]);
  assert.deepEqual(requests, [
    ['GET', root + '/records?state=active', ''],
    ['GET', root + '/records?state=scheduled&conversationId=chat%3A7&limit=10&cursor=20', ''],
    ['GET', root + '/records', ''],
    ['GET', root + '/records/' + callId, ''],
  ]);
});

test('only a cancelled receipt confirms success, including a race with dialing', async (t) => {
  const outcomes = [
    ['cancelled', 'cancelled'],
    ['dialing', 'too_late'],
    ['unknown_outcome', 'unknown_outcome'],
    ['failed', 'not_cancelled'],
  ];
  const { run, requests } = await fixture(
    t,
    outcomes.map(([state]) => ({ ...record, state })),
  );
  for (const [state, status] of outcomes) {
    const receipt = await run(['voice', 'cancel', callId], state === 'cancelled' ? 0 : 1);
    assert.equal(receipt.status, status);
    assert.equal(receipt.call.state, state);
    assert.equal(receipt.call.canCancel, false);
  }
  assert.deepEqual(
    requests,
    Array(outcomes.length).fill(['POST', root + '/records/' + callId + '/cancel', '{}']),
  );
});

test('mismatched, failed and lost cancellation receipts do not trigger a second write', async (t) => {
  const { run } = await fixture(t, [
    { ...record, callId: 'vc_' + 'b'.repeat(32), state: 'cancelled' },
    { error: { code: privateField, message: privateField, requestId: privateField } },
    null,
  ]);
  for (let i = 0; i < 3; i++) {
    const error = await run(['voice', 'cancel', callId], 1);
    assert.match(error, /Cancellation unconfirmed.*hh voice info/);
    if (i === 1) assert.match(error, /HTTP 503/);
  }
});

test('invalid input never reaches the service', async (t) => {
  const { run } = await fixture(t, []);
  for (const args of [
    ['test'],
    ['cancel', '../settings'],
    ['cancel', callId, callId],
    ['list', '--state', 'active', '--state', 'all'],
    ['list', '--state', 'bogus'],
    ['list', '--cursor', '-1'],
    ['list', '--limit', '101'],
    ['status', '--show-phone'],
  ]) {
    assert.match(await run(['voice', ...args], 1), /Usage: hh voice status/);
  }
});
