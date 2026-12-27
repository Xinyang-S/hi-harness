import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { forkPoints, forkReply } from '../dist/cli-sidechat-fork.js';
import { GatewayClientError } from '../dist/client.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const requestId = randomUUID();
const source = 'saved-sidechat';
const reply = {
  id: 'earlier-reply',
  role: 'assistant',
  canFork: true,
  createdAt: '2026-01-01T01:00:00.000Z',
  text: 'private reply',
};
const page = {
  conversationId: source,
  purpose: 'history',
  profileId: 'codex',
  kind: 'codex',
  messages: [reply],
  messageWindow: { firstSeq: 3, lastSeq: 3 },
  hasEarlier: true,
};
const result = {
  conversationId: 'branch',
  purpose: 'history',
  title: 'private title',
  nativeSessionId: 'private session',
  messages: [{ ...reply, id: 'copy', forkedFromConversationId: source }],
};
const pointArgs = ['--conversation', source];
const args = [...pointArgs, '--message', reply.id, '--request-id', requestId];
const input = { conversationId: source, messageId: reply.id, requestId };
const receipt = { sourceConversationId: source, messageId: reply.id, requestId };

async function server(t, handle) {
  const endpoint = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
    try {
      assert.equal(req.headers.authorization, 'Bearer test-account');
      assert.equal(req.headers['x-agent-id'], 'test-agent');
      handle(req, res, body);
    } catch (error) {
      res.destroy();
      assert.fail(String(error));
    }
  });
  await new Promise((resolve) => endpoint.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => endpoint.close(resolve)));
  return (...args) =>
    execute(process.execPath, [cli, 'chat', ...args], {
      env: {
        ...process.env,
        HH_URL: 'http://127.0.0.1:' + endpoint.address().port,
        HH_API_TOKEN: 'test-account',
        HH_AGENT_ID: 'test-agent',
      },
      timeout: 20000,
    });
}

test('fork points page local rows only, hide reply bodies by default and sanitize previews on request', async (t) => {
  let requests = 0;
  const run = await server(t, (req, res, body) => {
    assert.equal(req.method, 'GET');
    assert.equal(body, undefined);
    const earlier = ++requests === 2;
    assert.equal(
      req.url,
      '/v1/chat/conversations/saved-sidechat?limit=60&events=0' +
        (earlier ? '&beforeSeq=7' : '') +
        '&paged=1&source=conversation',
    );
    res.end(
      JSON.stringify({
        ...page,
        messageWindow: earlier ? { firstSeq: 1, lastSeq: 6 } : { firstSeq: 7, lastSeq: 12 },
        hasEarlier: !earlier,
        messages: [
          { ...reply, role: 'user', id: 'ignored-user' },
          { ...reply, canFork: undefined, id: 'not-supported' },
          { ...reply, userInputRequest: {}, id: 'question' },
          { ...reply, userInputReply: {}, id: 'response' },
          { ...reply, source: { kind: 'event' }, id: 'event' },
          earlier
            ? {
                ...reply,
                text: '你好\u001b[31m\u202e\n' + '😀'.repeat(160),
                forkedFromConversationId: 'ancestor',
              }
            : reply,
        ],
      }),
    );
  });
  const first = await run('fork-points', ...pointArgs);
  assert.equal(first.stderr, '');
  assert.doesNotMatch(
    first.stdout,
    /private|ignored|not-supported|response|question|event|preview/,
  );
  const parsed = JSON.parse(first.stdout);
  assert.equal(parsed.nextBeforeSeq, 7);
  assert.equal(parsed.points.length, 1);
  assert.equal(parsed.points[0].messageId, reply.id);
  assert.match(parsed.points[0].suggestedRequestId, /^[0-9a-f-]{36}$/);
  const previous = await run('fork-points', ...pointArgs, '--before-seq', '7', '--preview');
  const older = JSON.parse(previous.stdout);
  assert.equal(older.nextBeforeSeq, undefined);
  assert.equal(older.points[0].truncated, true);
  assert.match(older.points[0].preview, /^你好/);
  assert.equal(Array.from(older.points[0].preview).length, 160);
  assert.doesNotMatch(older.points[0].preview, /[\p{Cc}\p{Cf}]/u);
  assert.equal(requests, 2);
});

test('an empty eligible page can still lead to an earlier page', async () => {
  const list = await forkPoints(pointArgs, () => ({
    get: async () => ({ ...page, messages: [] }),
  }));
  assert.deepEqual(list, { conversationId: source, points: [], nextBeforeSeq: 3 });
  const unsupported = await forkPoints(pointArgs, () => ({
    get: async () => ({
      ...page,
      kind: 'pi',
      messages: [{ ...reply, canFork: undefined }],
      hasEarlier: false,
    }),
  }));
  assert.deepEqual(unsupported, { conversationId: source, points: [] });
});

test('wrong source, malformed or non-advancing pages cannot supply a preview', async () => {
  for (const change of [
    { conversationId: 'other' },
    { messageWindow: undefined },
    { purpose: 'main' },
    { purpose: 'goal' },
    { nativeWindow: {} },
    { messages: [reply, reply] },
    { messages: [{ ...reply, id: 'unsafe\u001b' }] },
    { messageWindow: { firstSeq: 2, lastSeq: 5 } },
  ])
    await assert.rejects(
      forkPoints([...pointArgs, '--before-seq', '5', '--preview'], () => ({
        get: async () => ({ ...page, ...change }),
      })),
      /Could not verify/,
    );
});

test('invalid or repeated options fail before a read or write and never create a whole-chat copy', async () => {
  let calls = 0;
  const create = () => {
    calls++;
  };
  for (const options of [
    [],
    pointArgs,
    [...pointArgs, '--message', reply.id],
    [...pointArgs, '--request-id', requestId],
    [...args, '--message', 'other'],
    [...args, '--title', 'private'],
    [...args, '--preview'],
    [...pointArgs, '--message', '../wrong', '--request-id', requestId],
    [...pointArgs, '--message', reply.id, '--request-id', 'not-a-uuid'],
  ])
    await assert.rejects(forkReply(options, create), /Usage: hh chat fork /);
  for (const options of [
    ['--conversation', '..'],
    [...pointArgs, '--preview', '--preview'],
    [...pointArgs, '--limit', '201'],
    [...pointArgs, '--limit', '2.5'],
    [...pointArgs, '--before-seq', '0'],
    [...pointArgs, '--native'],
  ])
    await assert.rejects(forkPoints(options, create), /Usage: hh chat fork-points/);
  assert.equal(calls, 0);
});

test('a lost response leaves a retryable identity and a manual replay submits exactly the same request', async (t) => {
  const requests = [];
  const run = await server(t, (req, res, body) => {
    assert.equal(req.url, '/v1/chat/sidechats');
    assert.equal(req.method, 'POST');
    assert.deepEqual(body, { ...input, action: 'fork' });
    requests.push(body);
    if (requests.length === 1) res.destroy();
    else res.end(JSON.stringify(result));
  });
  await assert.rejects(run('fork', ...args), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stderr, '');
    assert.deepEqual(JSON.parse(error.stdout), {
      ...receipt,
      status: 'unconfirmed',
      retry: 'reuse_same_arguments',
    });
    return true;
  });
  assert.equal(requests.length, 1);
  const recovered = await run('fork', ...args);
  assert.equal(recovered.stderr, '');
  assert.deepEqual(JSON.parse(recovered.stdout), {
    ...receipt,
    status: 'forked',
    conversationId: 'branch',
  });
  assert.deepEqual(requests, [requests[0], requests[0]]);
});

test('a fork receipt must point to another side chat with one matching parent link', async () => {
  for (const change of [
    { conversationId: source },
    { conversationId: 'private\nid' },
    { purpose: 'goal' },
    { messages: [] },
    { messages: [reply], hasEarlier: true },
    { messages: [{ ...reply, forkedFromConversationId: 'elsewhere' }] },
    { messages: [{ ...reply, role: 'user', forkedFromConversationId: source }] },
    { messages: [...result.messages, ...result.messages] },
  ]) {
    const actual = await forkReply(args, () => ({
      forkSidechat: async () => ({ ...result, ...change }),
    }));
    assert.equal(actual.status, 'unconfirmed');
    assert.equal(actual.conversationId, undefined);
  }
  const replay = await forkReply(args, () => ({
    forkSidechat: async () => ({ ...result, messages: [...result.messages, reply] }),
  }));
  assert.equal(replay.status, 'forked');
});

test('the CLI refuses denied requests and reports divergent or uncertain native outcomes without exposing errors', async () => {
  for (const [http, code, status] of [
    [401, 'unauthenticated', 'access_denied'],
    [403, 'forbidden', 'access_denied'],
    [404, 'not_found', 'point_unavailable'],
    [400, 'invalid_request', 'point_unavailable'],
    [409, 'sidechat_history_mismatch', 'history_mismatch'],
    [503, 'unknown_outcome', 'unconfirmed'],
  ]) {
    const fail = async () => {
      throw new GatewayClientError(http, code, 'private detail', 'private request');
    };
    const actual = await forkReply(args, () => ({ forkSidechat: fail }));
    assert.equal(actual.status, status);
    assert.doesNotMatch(JSON.stringify(actual), /private/);
    await assert.rejects(
      forkPoints(pointArgs, () => ({ get: fail })),
      status === 'access_denied' ? /Access denied/ : /Could not read/,
    );
  }
});
