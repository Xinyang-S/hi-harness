import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const token = 'cli-test-account-token';

async function serve(t, responses, input) {
  const remaining = [...responses];
  const server = createServer(async (request, response) => {
    try {
      const [method, path, output, expectedBody] = remaining.shift();
      assert.equal(request.method, method);
      assert.equal(request.url, path);
      assert.equal(request.headers.authorization, 'Bearer ' + token);
      assert.equal(request.headers['x-agent-id'], 'test-agent');
      if (expectedBody) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        assert.deepEqual(JSON.parse(Buffer.concat(chunks)), expectedBody);
      }
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(output));
    } catch (error) {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'unexpected_request' } }));
      t.diagnostic(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_API_TOKEN: token,
    HH_AGENT_ID: 'test-agent',
  };
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    assert.equal(remaining.length, 0);
  });
  return async (...args) => {
    const running = execute(process.execPath, [cli, ...args], { env, timeout: 8000 });
    if (input !== undefined) running.child.stdin.end(input);
    const { stdout } = await running;
    return JSON.parse(stdout);
  };
}

test('task inbox requests are scoped, paginated and filter decisions at the server', async (t) => {
  const page = { items: [{ taskId: 'item', revision: 3 }], nextCursor: 'opaque/+?' };
  const decision = { taskId: 'a/b', state: 'awaiting_confirmation' };
  const run = await serve(t, [
    ['GET', '/v1/tasks?limit=20&view=needs_me', page],
    [
      'GET',
      '/v1/tasks?limit=3&state=awaiting_confirmation&cursor=opaque%2F%2B%3F',
      { items: [decision] },
    ],
    ['GET', '/v1/tasks/a%2Fb', decision],
  ]);
  assert.deepEqual(await run('task', 'list'), page);
  assert.deepEqual(
    await run('task', 'list', '--limit', '3', '--view', 'decisions', '--cursor', page.nextCursor),
    { items: [decision] },
  );
  assert.deepEqual(await run('task', 'get', 'a/b'), decision);
});

test('completion requires a current human task and posts the reviewed revision', async (t) => {
  const task = { taskId: 'item', revision: 4, state: 'in_progress', worker: 'human' };
  const saved = { ...task, revision: 5, state: 'done', notificationUnconfirmed: ['goal'] };
  const run = await serve(t, [
    ['GET', '/v1/tasks/item', task],
    ['GET', '/v1/tasks/item', { ...task, worker: 'agent' }],
    ['GET', '/v1/tasks/item', task],
    ['POST', '/v1/tasks/item/state', saved, { expectedRevision: 4, state: 'done' }],
  ]);
  const complete = (revision) => run('task', 'complete', 'item', '--revision', revision);
  await assert.rejects(complete('3'), /Task changed/);
  await assert.rejects(complete('4'), /human tasks/);
  assert.deepEqual(await complete('4'), saved);
});

test('decisions preserve the requested version and delivery without printing private feedback', async (t) => {
  const confirmationId = '384397fc-a76a-4a13-910a-d6b312efd1a7';
  const receipt = {
    taskId: 'item',
    confirmationId,
    respondedAt: '2026-08-01T00:00:00Z',
    decision: 'revise',
    delivery: 'pending',
  };
  const feedback = 'Try again.\n请先检查。';
  const body = { confirmationId, expectedRevision: 2, decision: 'revise', feedback };
  const run = await serve(
    t,
    [
      ['POST', '/v1/tasks/item/confirm', { ...receipt, feedback, principalId: 'private' }, body],
      ['POST', '/v1/tasks/item/confirm', { ...receipt, taskId: 'other' }, body],
    ],
    feedback + '\n',
  );
  const reply = () =>
    run(
      'task',
      'reply',
      'item',
      '--revision',
      '2',
      '--confirmation',
      confirmationId,
      '--decision',
      'revise',
      '--feedback-stdin',
    );
  assert.deepEqual(await reply(), receipt);
  await assert.rejects(reply(), /Unexpected decision receipt/);
});

test('task commands reject ambiguous arguments and incomplete decisions locally', async (t) => {
  const run = await serve(t, []);
  for (const args of [
    ['list', '--limit', '101'],
    ['list', '--view', 'unknown'],
    ['get', '..'],
    ['get', 'one', 'two'],
    ['get', 'one', '--revision', '1'],
    ['complete', 'one', '--revision', '2', '--revision', '3'],
    ['complete', 'one', '--revision', '1.5'],
    ['reply', 'one', '--confirmation', 'bad', '--decision', 'approve', '--revision', '4'],
    [
      'reply',
      'one',
      '--confirmation',
      '384397fc-a76a-4a13-910a-d6b312efd1a7',
      '--decision',
      'revise',
      '--revision',
      '4',
    ],
  ]) {
    await assert.rejects(
      run('task', ...args),
      (error) => error.code === 1 && error.stdout === '' && !error.stderr.includes('Gateway'),
    );
  }
});

const sourcePath = '/v1/chat/conversations/source';
const userMessage = { id: 'message-id', role: 'user', clientMessageId: 'request-id' };
const generated = {
  memoryId: 'generated-record',
  origin: 'memory-compress',
  content: 'Checklist R17',
  evidence: [{ sourceId: 'message:message-id' }],
};

test('generation verifies the exact source message across wiki pages', async (t) => {
  const run = await serve(t, [
    [
      'POST',
      '/v1/chat/history-sessions/create',
      { conversationId: 'source' },
      { profileId: 'codex', clientConversationId: 'request-id' },
    ],
    [
      'POST',
      sourcePath + '/messages',
      { messages: [userMessage] },
      { text: 'My release checklist is R17.', clientMessageId: 'request-id' },
    ],
    [
      'GET',
      '/v1/chat/memory-documents?limit=100',
      {
        items: [{ ...generated, evidence: [{ sourceId: 'message:unrelated' }] }],
        nextCursor: '100',
      },
    ],
    ['GET', '/v1/chat/memory-documents?cursor=100&limit=100', { items: [generated] }],
  ]);
  assert.deepEqual(
    await run(
      'memory',
      'generate',
      '--profile',
      'codex',
      '--request-id',
      'request-id',
      '--text',
      'My release checklist is R17.',
    ),
    {
      status: 'generated',
      conversationId: 'source',
      requestId: 'request-id',
      messageId: 'message-id',
      entries: [generated],
    },
  );
});

test('recall preserves partial results and Chat reads only the run started by its message', async (t) => {
  const recall = {
    partial: true,
    rerank: { state: 'unavailable', reason: 'jev_not_available' },
    items: [{ content: 'Checklist R17' }],
  };
  const run = await serve(t, [
    ['POST', '/v1/memories/recall', recall, { query: 'checklist', mode: 'keyword', topK: 3 }],
    ['GET', '/v1/chat/conversations/main', { conversationId: 'source' }],
    [
      'POST',
      sourcePath + '/messages',
      {
        messages: [
          userMessage,
          {
            role: 'assistant',
            source: { kind: 'speak', conversationId: 'source', runId: 'wanted' },
            text: 'R17',
          },
          { role: 'assistant', runId: 'other', text: 'Unrelated reply' },
        ],
        runs: [
          {
            runId: 'wanted',
            status: 'succeeded',
            trigger: { kind: 'human', messageId: 'message-id' },
          },
          {
            runId: 'other',
            status: 'failed',
            trigger: { kind: 'human', messageId: 'another-user-message' },
          },
        ],
      },
      { text: 'Which checklist?', clientMessageId: 'request-id' },
    ],
    [
      'GET',
      sourcePath + '/runs/wanted',
      {
        status: 'succeeded',
        messages: [
          {
            role: 'assistant',
            phase: 'commentary',
            content: [{ type: 'text', text: 'Checking...' }],
          },
        ],
      },
    ],
  ]);
  assert.deepEqual(
    await run('memory', 'recall', '--mode', 'keyword', '--query', 'checklist', '--top-k', '3'),
    recall,
  );
  assert.deepEqual(
    await run('chat', 'send', '--request-id', 'request-id', '--text', 'Which checklist?'),
    {
      status: 'succeeded',
      conversationId: 'source',
      requestId: 'request-id',
      messageId: 'message-id',
      runId: 'wanted',
      reply: 'R17',
    },
  );
});
