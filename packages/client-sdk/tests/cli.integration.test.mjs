import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const token = 'cli-test-account-token';

async function serve(t, responses, { raw = false } = {}) {
  const remaining = [...responses];
  const server = createServer(async (request, response) => {
    try {
      const [method, path, output, expectedBody, status = 200] = remaining.shift();
      assert.equal(request.method, method);
      assert.equal(request.url, path);
      assert.equal(request.headers.authorization, 'Bearer ' + token);
      assert.equal(request.headers['x-agent-id'], 'test-agent');
      if (expectedBody) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        assert.deepEqual(JSON.parse(Buffer.concat(chunks)), expectedBody);
      }
      response.statusCode = status;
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
    const { stdout } = await execute(process.execPath, [cli, ...args], { env, timeout: 8000 });
    return raw ? stdout : JSON.parse(stdout);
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

const exportArgs = ['chat', 'export', '--conversation', 'source'];
const sidechat = { conversationId: 'source', purpose: 'history', sidechatOrigin: 'hh' };
const metadata = '/v1/conversations/source';
const localPage = sourcePath + '?limit=40&events=0&paged=1&source=conversation';
const createdAt = '2026-04-01T12:00:00.000Z';

test('chat export selects display text, keeps chronological order and omits non-chat data', async (t) => {
  const user = { role: 'user', createdAt, text: 'private' };
  const reply = { role: 'assistant', createdAt, text: 'private' };
  const run = await serve(t, [
    ['GET', metadata, { ...sidechat, title: 'private' }],
    [
      'GET',
      localPage,
      {
        ...sidechat,
        messageWindow: { firstSeq: 12, lastSeq: 30 },
        hasEarlier: true,
        messages: [
          {
            ...user,
            text: '早上好\n![private](</home/private/.hh-attachments/id/file.png>)\n<system-reminder>private</system-reminder>',
            quote: { text: 'private' },
            references: [{ text: 'private' }],
          },
          { ...reply, text: '<environment_context>private</environment_context>' },
          { ...user, origin: 'session' },
          { ...reply, source: { kind: 'event' } },
          { ...reply, origin: 'platform' },
          { ...reply, source: { kind: 'goal' } },
          { ...reply, source: { kind: 'speak', conversationId: 'other' } },
          { ...reply, extension: {} },
          { ...reply, card: {} },
          { ...user, cardResponse: {} },
          { ...reply, userInputRequest: {} },
          { ...user, userInputReply: {} },
          { ...reply, text: 'Ready', recalledMemories: ['private'], runId: 'private' },
          {
            ...reply,
            text: 'Done',
            origin: 'platform',
            source: { kind: 'speak', conversationId: 'source' },
          },
        ],
        fileRoots: ['private'],
        artifacts: ['private'],
        events: ['private'],
        nativeSessionId: 'private',
      },
    ],
    ['GET', metadata, sidechat],
    [
      'GET',
      sourcePath + '?limit=2&events=0&beforeSeq=12&paged=1&source=conversation',
      {
        ...sidechat,
        messageWindow: { firstSeq: 10, lastSeq: 11 },
        hasEarlier: true,
        messages: [user, { ...reply, origin: 'session' }],
      },
    ],
  ]);
  const page = await run(...exportArgs);
  assert.deepEqual(page, {
    messages: [
      { role: 'user', createdAt, text: '早上好' },
      { role: 'assistant', createdAt, text: 'Ready' },
      { role: 'assistant', createdAt, text: 'Done' },
    ],
    nextBeforeSeq: 12,
  });
  assert.deepEqual(
    await run(
      ...exportArgs,
      '--before-seq',
      String(page.nextBeforeSeq),
      '--limit',
      '2',
      '--speaker',
      'assistant',
    ),
    { messages: [], nextBeforeSeq: 10 },
  );
});

test('Markdown export keeps arbitrary message markup literal and can mask lines containing locations', async (t) => {
  const view = { conversationId: 'source', purpose: 'goal' };
  const run = await serve(
    t,
    [
      ['GET', metadata, view],
      [
        'GET',
        localPage,
        {
          ...view,
          messageWindow: { firstSeq: 1, lastSeq: 2 },
          hasEarlier: true,
          messages: [
            { role: 'user', createdAt, text: 'private' },
            {
              role: 'assistant',
              createdAt,
              text: [
                'Notes\r<img src=x>',
                '~'.repeat(12),
                '## Spoof',
                '\u001bhidden\u0007',
                '[site](https://private.example.com)',
                'C:\\Users\\Private Name\\plan.md',
                '/home/private/plan.md',
                '\\\\private\\share\\plan.md',
                'done',
              ].join('\n'),
            },
          ],
        },
      ],
    ],
    { raw: true },
  );
  const text = await run(
    ...exportArgs,
    '--speaker',
    'assistant',
    '--format',
    'markdown',
    '--redact-locations',
  );
  assert.equal(
    text,
    [
      '# Chat excerpt',
      '',
      '## Assistant · ' + createdAt,
      '',
      '    Notes',
      '    <img src=x>',
      '    ' + '~'.repeat(12),
      '    ## Spoof',
      '    hidden',
      ...Array(4).fill('    [location removed]'),
      '    done',
      '',
    ].join('\n'),
  );
});

test('chat export rejects ambiguous or invalid selectors before contacting the Gateway', async (t) => {
  const run = await serve(t, []);
  for (const args of [
    [],
    ['--conversation', 'main'],
    ['--conversation', '..'],
    ['--conversation', 'source', '--conversation', 'other'],
    ['--conversation', 'source', '--speaker', 'system'],
    ['--conversation', 'source', '--before-seq', '-1'],
    ['--conversation', 'source', '--limit', '201'],
    ['--conversation', 'source', '--format', 'html'],
    ['--conversation', 'source', 'private'],
  ])
    await assert.rejects(run('chat', 'export', ...args), (error) => {
      assert.equal(error.stdout, '');
      assert.match(error.stderr, /Usage: hh chat export|--limit must be/);
      assert.doesNotMatch(error.stderr, /private/);
      return true;
    });
});

test('chat export declines external, unknown, archived or mismatched metadata without fetching text', async (t) => {
  const views = [
    { ...sidechat, sidechatOrigin: 'external' },
    { ...sidechat, sidechatOrigin: undefined },
    { ...sidechat, sidechatArchived: true },
    { ...sidechat, conversationId: 'other' },
  ];
  const run = await serve(
    t,
    views.map((view) => ['GET', metadata, view]),
  );
  for (const _ of views)
    await assert.rejects(run(...exportArgs), { stdout: '', stderr: /active hi harness sidechat/ });
});

test('chat export fails without partial output on unrelated pages, oversize text and Gateway errors', async (t) => {
  const view = { conversationId: 'source' };
  const page = {
    ...view,
    purpose: 'main',
    messageWindow: { firstSeq: 1, lastSeq: 1 },
    messages: [{ role: 'user', createdAt, text: 'private' }],
  };
  const run = await serve(t, [
    ['GET', metadata, view],
    ['GET', localPage, { ...page, conversationId: 'other' }],
    ['GET', metadata, view],
    ['GET', localPage, { ...page, nativeWindow: { next: 'private' } }],
    ['GET', metadata, view],
    [
      'GET',
      localPage,
      { ...page, messages: [{ role: 'user', createdAt, text: '计'.repeat(350000) }] },
    ],
    [
      'GET',
      metadata,
      { error: { code: 'private', requestId: token, message: 'private' } },
      undefined,
      403,
    ],
  ]);
  for (const expected of [/local message window/, /local message window/, /1 MiB/, /HTTP 403/])
    await assert.rejects(run(...exportArgs), (error) => {
      assert.equal(error.stdout, '');
      assert.match(error.stderr, expected);
      assert.doesNotMatch(error.stderr, /private|cli-test-account-token/);
      return true;
    });
});
