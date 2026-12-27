import { execFile } from 'node:child_process';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { eventIdFromRequestId } from '@hi-harness/contracts/event-id';
import { inspectActivity } from '../dist/activity-command.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const hidden = 'never_print';
const request = hidden + '–测试';
const instant = '2026-12-01T00:00:00.000Z';
const id = eventIdFromRequestId(request);
const main = { type: 'main_session', id: 'same' };
const goal = { type: 'goal_session', id: 'same' };
const wait = { type: 'goal_session', id: 'waiting' };
const decisions = [
  { target: main, tag: 'do' },
  { target: goal, tag: 'do' },
  { target: wait, tag: 'wait' },
];
const decided = { status: 'decided', batchId: hidden, decisions };
const accepted = {
  status: 'accepted',
  receipt: { batch_id: hidden, status: 'duplicate' },
  receivedAt: instant,
};
const pending = { status: 'pending', reason: 'receipt_unconfirmed' };
const event = {
  eventId: id,
  received: {
    event: {
      request_id: request,
      timestamp: instant,
      client: { app: '日报', os: hidden, detail: { token: hidden } },
      body: hidden,
      context: hidden,
      decision_preview: { body: hidden },
    },
    receive_timestamp: instant,
  },
  evaluation: decided,
  delivery: pending,
  memoryDecision: { tag: 'record', batchId: hidden },
  handoffs: [
    { target: goal, state: 'accepted' },
    { target: main, state: 'pending' },
  ],
};
const clean = {
  ...event,
  eventId: eventIdFromRequestId('another'),
  received: { ...event.received, event: { ...event.received.event, request_id: 'another' } },
  handoffs: undefined,
  delivery: accepted,
};

async function serve(t, responses) {
  const items = [...responses];
  const server = createServer((req, res) => {
    const [path, body, status = 200] = items.shift() ?? [];
    assert.equal(req.method, 'GET');
    assert.equal(req.url, path);
    assert.equal(req.headers.authorization, 'Bearer ' + hidden);
    assert.equal(req.headers['x-agent-id'], 'pa');
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.equal(items.length, 0);
  });
  return (args, input = '') =>
    new Promise((resolve, reject) => {
      const child = execFile(
        process.execPath,
        [cli, 'activity', ...args],
        {
          timeout: 14000,
          env: {
            ...process.env,
            HH_API_TOKEN: hidden,
            HH_AGENT_ID: 'pa',
            HH_URL: 'http://127.0.0.1:' + server.address().port,
          },
        },
        (error, stdout, stderr) => {
          try {
            assert.ok(!(stdout + stderr).includes(hidden));
            if (error) {
              assert.equal(stdout, '');
              assert.equal(error.code, 1);
              reject(new Error(stderr));
            } else {
              assert.equal(stderr, '');
              resolve(args.includes('--help') ? stdout : JSON.parse(stdout));
            }
          } catch (problem) {
            reject(problem);
          }
        },
      );
      child.stdin.on('error', (e) => {
        if (e.code !== 'EPIPE') reject(e);
      });
      child.stdin.end(input);
    });
}

test('one request per page, local filtering, and cursor progression across a page with no matches', async (t) => {
  const run = await serve(t, [
    ['/v1/events?limit=1', { items: [clean], nextCursor: 'aa+/=' }],
    ['/v1/events?limit=2&cursor=aa%2B%2F%3D', { items: [clean, event] }],
  ]);
  const first = await run(['list', '--issues-only', '--limit', '1']);
  assert.deepEqual(first, { scanned: 1, withIssues: 0, items: [], nextCursor: 'aa+/=' });
  const next = await run(['list', '--limit', '2', '--cursor', first.nextCursor, '--issues-only']);
  assert.equal(next.scanned, 2);
  assert.equal(next.withIssues, 1);
  assert.equal(next.nextCursor, null);
  assert.deepEqual(next.items, [
    {
      eventId: id,
      source: '日报',
      receivedAt: instant,
      expiredAt: null,
      evaluation: 'decided',
      reason: null,
      counts: { do: 2, wait: 1, record: 0, trash: 0 },
      memory: 'record',
      delivery: pending,
      issues: ['receipt_unconfirmed'],
    },
  ]);
});

test('show by event or exact source ID returns the same per-target facts with no raw content', async (t) => {
  const run = await serve(t, [
    ['/v1/events/' + id, event],
    ['/v1/events/' + id, event],
  ]);
  const fromEvent = await run(['show', '--event', id]);
  const fromSource = await run(['show', '--request-id-stdin'], request + '\r\n');
  assert.deepEqual(fromSource, fromEvent);
  assert.deepEqual(fromSource.targets, [
    { ...main, tag: 'do', handoff: 'pending' },
    { ...goal, tag: 'do', handoff: 'accepted' },
    { ...wait, tag: 'wait', handoff: null },
  ]);
});

test('do not project a single receipt onto several pending or legacy targets', () => {
  const detail = (change) => inspectActivity({ ...event, handoffs: undefined, ...change });
  assert.deepEqual(
    detail({}).targets.map((r) => r.handoff),
    ['unknown', 'unknown', null],
  );
  const legacy = detail({ delivery: { status: 'pending', reason: 'legacy_receipt_unconfirmed' } });
  assert.deepEqual(legacy.summary.issues, ['legacy_receipt_unconfirmed']);
  assert.deepEqual(
    legacy.targets.map((r) => r.handoff),
    ['unconfirmed', 'unconfirmed', null],
  );
  const completed = detail({ delivery: accepted });
  assert.deepEqual(
    completed.targets.map((r) => r.handoff),
    ['accepted', 'accepted', null],
  );
  assert.deepEqual(completed.summary.delivery, {
    status: 'accepted',
    receipt: 'duplicate',
    receivedAt: instant,
  });
  const single = detail({
    evaluation: { ...decided, decisions: [decisions[0]] },
    delivery: { status: 'queued' },
  });
  assert.equal(single.targets[0].handoff, 'queued');
  assert.deepEqual(single.summary.issues, []);
});

test('preserve expiration and earlier judgments through pending and discarded evaluations', () => {
  const sample = (evaluation) =>
    inspectActivity({
      ...event,
      evaluation,
      expiredAt: instant,
      delivery: undefined,
      handoffs: undefined,
    });
  assert.equal(sample(null).summary.evaluation, null);
  for (const [status, reason] of [
    ['pending', 'timeout'],
    ['discarded', 'input_too_large'],
  ]) {
    const item = sample({ ...decided, status, reason });
    assert.equal(item.summary.expiredAt, instant);
    assert.equal(item.summary.reason, reason);
    assert.deepEqual(item.summary.issues, ['decision_' + status]);
    assert.equal(item.summary.counts.do, 2);
    assert.equal(item.targets[2].handoff, null);
  }
});

test('reject inconsistent event IDs, duplicate targets and invented pending reasons, hide control characters', () => {
  for (const change of [
    { eventId: clean.eventId },
    { handoffs: [event.handoffs[0], event.handoffs[0]] },
    { handoffs: [{ target: wait, state: 'accepted' }] },
    { delivery: accepted },
    { evaluation: { ...decided, decisions: [decisions[0], decisions[0]] } },
    { delivery: { ...pending, reason: hidden } },
    { delivery: { ...accepted, receipt: { status: hidden } } },
    { evaluation: { ...decided, status: 'pending', reason: hidden } },
  ])
    assert.throws(() => inspectActivity({ ...event, ...change }), /verify/);
  const unsafe = structuredClone(clean);
  unsafe.received.event.client.app = '\u001b[31m' + hidden;
  unsafe.evaluation.decisions[0].target.id = hidden + '\u202e';
  const detail = inspectActivity(unsafe);
  assert.equal(detail.summary.source, null);
  assert.equal(detail.targets[0].id, null);
  assert.ok(!JSON.stringify(detail).includes(hidden));
});

test('reject stalled cursors, duplicate rows, mismatched detail and denied access without output', async (t) => {
  const run = await serve(t, [
    ['/v1/events?limit=30&cursor=a', { items: [], nextCursor: 'a' }],
    ['/v1/events?limit=30', { items: [event, event] }],
    ['/v1/events/' + id, clean],
    ['/v1/events/' + id, { error: { message: hidden, requestId: hidden, code: hidden } }, 403],
  ]);
  await assert.rejects(run(['list', '--cursor', 'a']), /verify/);
  await assert.rejects(run(['list']), /verify/);
  await assert.rejects(run(['show', '--event', id]), /verify/);
  await assert.rejects(run(['show', '--event', id]), /HTTP 403/);
});

test('invalid inputs fail before a request and help is available offline', async (t) => {
  const run = await serve(t, []);
  assert.match(await run(['show', '--help']), /hh activity show/);
  for (const args of [
    ['retry', hidden],
    ['list', '--limit', '101'],
    ['list', '--issues-only', '--issues-only'],
    ['show', '--event', '../' + hidden],
    ['show', '--event', id, '--request-id-stdin'],
    ['list', '--cursor', 'a\nb'],
  ])
    await assert.rejects(run(args), /Invalid activity/);
  for (const bad of [hidden + '\nb', Buffer.from([0xff]), ' '.repeat(4097), ''])
    await assert.rejects(run(['show', '--request-id-stdin'], bad), /Invalid activity/);
});
