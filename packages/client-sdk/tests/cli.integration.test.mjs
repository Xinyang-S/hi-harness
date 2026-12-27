import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const token = 'cli-test-account-token';

async function serve(t, responses, stdin) {
  let requests = 0;
  const remaining = [...responses];
  const server = createServer(async (request, response) => {
    try {
      requests++;
      const [method, path, output, expectedBody, status = 200] = remaining.shift();
      response.statusCode = status;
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
    assert.equal(requests, responses.length);
  });
  return async (...args) => {
    const pending = execute(process.execPath, [cli, ...args], { env, timeout: 8000 });
    if (stdin !== undefined && args.includes('--content-stdin')) pending.child.stdin.end(stdin);
    const { stdout } = await pending;
    return JSON.parse(stdout);
  };
}

const sourcePath = '/v1/chat/conversations/source';
const userMessage = { id: 'message-id', role: 'user', clientMessageId: 'request-id' };
const generated = {
  memoryId: 'generated-record',
  origin: 'memory-compress',
  content: 'Checklist R17',
  evidence: [{ sourceId: 'message:message-id' }],
};

test('memory review pages through cards and reads the source of a selected record', async (t) => {
  const card = { memoryId: 'note:1', title: 'Release', content: 'Checklist R17' };
  const page = { items: [card], nextCursor: 'next/+&', total: 2 };
  const detail = {
    ...generated,
    ...card,
    revision: 4,
    sources: [{ sourceId: 'message:message-id', text: 'Use R17.' }],
  };
  const path = '/v1/chat/memory-documents';
  const run = await serve(t, [
    ['GET', path + '?text=R17+%26+R18&type=observation&limit=1&view=cards', page],
    [
      'GET',
      path + '?cursor=next%2F%2B%26&text=R17+%26+R18&type=observation&limit=1&view=cards',
      { items: [] },
    ],
    ['GET', path + '/note%3A1', detail],
  ]);
  const flags = ['--text', 'R17 & R18', '--type', 'observation', '--limit', '1'];
  const result = await run('memory', 'list', ...flags);
  assert.deepEqual(result, page);
  assert.deepEqual(await run('memory', 'list', ...flags, '--cursor', result.nextCursor), {
    items: [],
  });
  assert.deepEqual(await run('memory', 'get', result.items[0].memoryId), detail);
});

test('memory edits keep multiline input, send only selected fields and never retry conflicts', async (t) => {
  const path = '/v1/chat/memory-documents/note%3A1/update';
  const content = '发布流程\nCheck R18 before shipping.';
  const updated = { memoryId: 'note:1', revision: 5, content };
  const run = await serve(
    t,
    [
      [
        'POST',
        path,
        updated,
        { expectedRevision: 4, content, certainty: 'confirmed', applicability: 'workspace' },
      ],
      [
        'POST',
        path,
        { error: { code: 'conflict', message: 'sensitive server details' } },
        { expectedRevision: 4, title: 'Revised' },
        409,
      ],
    ],
    content + '\r\n',
  );
  assert.deepEqual(
    await run(
      'memory',
      'edit',
      'note:1',
      '--revision',
      '4',
      '--content-stdin',
      '--certainty',
      'confirmed',
      '--scope',
      'workspace',
    ),
    updated,
  );
  await assert.rejects(
    run('memory', 'edit', 'note:1', '--revision', '4', '--title', 'Revised'),
    (error) => {
      assert.equal(error.code, 1);
      assert.equal(error.stdout, '');
      assert.match(error.stderr, /409 conflict/);
      assert.doesNotMatch(error.stderr, /sensitive server details/);
      return true;
    },
  );
});

test('memory review rejects malformed edits and invalid selections before contacting the gateway', async (t) => {
  const run = await serve(t, [], ' \n');
  for (const args of [
    ['list', '--limit', '201'],
    ['list', '--type', 'unknown'],
    ['get', '..'],
    ['get', 'generation-config'],
    ['edit', 'note', '--title', 'no revision'],
    ['edit', 'note', '--revision', '1'],
    ['edit', 'note', '--revision', '0', '--title', 'invalid'],
    ['edit', 'note', '--revision', '1', '--revision', '2', '--scope', 'user'],
    ['edit', 'note', '--revision', '1', '--content-stdin'],
  ])
    await assert.rejects(run('memory', ...args), { code: 1, stdout: '' });
});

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
