import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { truncate, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { testDirectory } from '../../../tests/support/test-directory.mjs';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const token = 'test-attachment-account';

function run(url, ...args) {
  return execute(process.execPath, [cli, 'chat', ...args], {
    env: { ...process.env, HH_URL: url, HH_API_TOKEN: url ? token : '', HH_AGENT_ID: 'test-agent' },
    timeout: 8000,
  });
}

async function serve(t, reply) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    requests.push({ url: req.url, method: req.method, headers: req.headers, body });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(reply(requests.length, res, body)));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { requests, url: 'http://127.0.0.1:' + server.address().port };
}

test('offline checks need no credentials and reject the full selection before any upload', async (t) => {
  const dir = await testDirectory('attachments-');
  const path = join(dir, 'one.txt');
  const empty = join(dir, 'empty.txt');
  await writeFile(path, 'private');
  await writeFile(empty, '');
  assert.deepEqual(JSON.parse((await run('', 'upload', '--check', path)).stdout), {
    status: 'checked',
    files: [{ name: 'one.txt', sizeBytes: 7 }],
  });
  const { url, requests } = await serve(t, () => ({}));
  await assert.rejects(run(url, 'upload', path, path), { stderr: /only once/ });
  await assert.rejects(run(url, 'upload', path, dir), {
    stderr: /Attachment 2 must be a readable regular file/,
  });
  await assert.rejects(run(url, 'upload', path, empty), { stderr: /Attachment 2 must be between/ });
  await truncate(empty, 20 * 1024 * 1024 + 1);
  await assert.rejects(run(url, 'upload', path, empty), { stderr: /Attachment 2 must be between/ });
  await assert.rejects(run(url, 'upload', ...Array(9).fill(path)), { stderr: /one to eight/ });
  assert.equal(requests.length, 0);
});

test('upload sends raw bytes and basenames in order and retains only confirmed receipts on failure', async (t) => {
  const dir = await testDirectory('attachments-');
  const name = 'a & b.txt';
  const bytes = Buffer.from([0, 255, 1, 2]);
  const paths = [name, 'second.txt', 'third.txt'].map((item) => join(dir, item));
  for (const path of paths) await writeFile(path, bytes);
  const receipt = { attachmentId: randomUUID(), name, kind: 'file', sizeBytes: bytes.length };
  const { url, requests } = await serve(t, (i) => ({
    ...receipt,
    sizeBytes: i === 1 ? 4 : 3,
    detail: 'private details',
  }));
  await assert.rejects(run(url, 'upload', ...paths), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stderr, '');
    assert.deepEqual(JSON.parse(error.stdout), {
      status: 'upload_unconfirmed',
      uploaded: [receipt],
      unconfirmed: { name: 'second.txt', sizeBytes: 4 },
      notAttempted: [{ name: 'third.txt', sizeBytes: 4 }],
    });
    return true;
  });
  assert.deepEqual(
    requests.map((req) => req.url),
    ['/v1/chat/attachments?name=a+%26+b.txt', '/v1/chat/attachments?name=second.txt'],
  );
  for (const req of requests) {
    assert.equal(req.method, 'POST');
    assert.deepEqual(req.body, bytes);
    assert.equal(req.headers.authorization, 'Bearer ' + token);
    assert.equal(req.headers['x-agent-id'], 'test-agent');
    assert.equal(req.headers['content-type'], 'application/octet-stream');
  }
});

test('upload never follows a redirect or retries an uncertain upload', async (t) => {
  const { url, requests } = await serve(t, (_, res) => {
    res.writeHead(307, { Location: '/other' });
    return {};
  });
  const path = join(await testDirectory('attachments-'), 'one.txt');
  await writeFile(path, 'private');
  await assert.rejects(run(url, 'upload', path), { code: 1, stdout: /upload_unconfirmed/ });
  assert.equal(requests.length, 1);
});

test('attachment-only retries reuse the request identity and require the exact ordered IDs in the saved message', async (t) => {
  const ids = [randomUUID(), randomUUID()];
  const { url, requests } = await serve(t, (i) => ({
    messages: [
      {
        id: 'message-id',
        role: 'user',
        clientMessageId: 'request-id',
        attachments: (i === 1 ? ids : ids.toReversed()).map((attachmentId) => ({ attachmentId })),
      },
    ],
  }));
  const args = [
    'send',
    '--conversation',
    'demo',
    '--attachment',
    ids[0],
    '--attachment',
    ids[1],
    '--request-id',
    'request-id',
    '--wait-seconds',
    '0',
  ];
  assert.deepEqual(JSON.parse((await run(url, ...args)).stdout), {
    status: 'accepted',
    conversationId: 'demo',
    messageId: 'message-id',
    requestId: 'request-id',
  });
  await assert.rejects(run(url, ...args), { code: 1, stdout: /attachments_unconfirmed/ });
  assert.equal(requests.length, 2);
  for (const req of requests) {
    assert.equal(req.url, '/v1/chat/conversations/demo/messages');
    assert.equal(req.headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(req.body), {
      text: '',
      clientMessageId: 'request-id',
      attachmentIds: ids,
    });
  }
});

test('send rejects file paths, duplicate or excessive IDs and plugin commands before resolving the conversation', async (t) => {
  const { url, requests } = await serve(t, () => ({}));
  const id = randomUUID();
  for (const ids of [
    ['note.txt'],
    [id, id.toUpperCase()],
    Array.from({ length: 9 }, () => randomUUID()),
  ]) {
    await assert.rejects(run(url, 'send', ...ids.flatMap((value) => ['--attachment', value])), {
      stderr: /unique attachment IDs/,
    });
  }
  await assert.rejects(
    run(url, 'send', '--attachment', id, '--text', 'hh install @example/hello-harness'),
    { stderr: /Plugin commands do not accept/ },
  );
  assert.equal(requests.length, 0);
});
