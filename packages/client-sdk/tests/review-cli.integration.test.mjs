import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

async function setup(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'hh-review-'));
  const chats = new Map();
  const requests = [];
  let beforeRead;
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const data = parts.length ? JSON.parse(Buffer.concat(parts)) : undefined;
    const path = req.url.split('?')[0];
    const id = path.split('/')[4];
    const view = chats.get(id);
    requests.push({ method: req.method, path });
    const send = (value) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (path === '/v1/chat/history-sessions/create') {
      const key = data.clientConversationId;
      if (!chats.has(key))
        chats.set(key, {
          conversationId: key,
          purpose: 'history',
          permission: 'full',
          profileId: data.profileId,
          messages: [],
          canSend: true,
        });
      return send(chats.get(key));
    }
    if (path === '/v1/chat/sidechats' && data.action === 'rename') {
      chats.get(data.conversationId).title = data.name;
      return send({ ok: true });
    }
    if (view && req.method === 'GET') {
      if (beforeRead) await beforeRead();
      return send(view);
    }
    if (
      view &&
      path.endsWith('/runtime') &&
      data.permission === 'ask' &&
      view.messages.length === 0
    ) {
      view.permission = 'ask';
      return send(view);
    }
    if (
      view &&
      view.title?.startsWith('Review ') &&
      view.permission === 'ask' &&
      path.endsWith('/messages')
    ) {
      view.messages.push({
        id: 'source',
        role: 'user',
        createdAt: new Date(chats.size * 1000).toISOString(),
        ...data,
      });
      return send({ messageId: 'source' });
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":{"code":"not_found"}}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const env = {
    ...process.env,
    HH_URL: 'http://127.0.0.1:' + server.address().port,
    HH_API_TOKEN: 'test-token',
    HH_AGENT_ID: 'test-agent',
  };
  const git = async (...args) => (await execute('git', args, { cwd })).stdout.trim();
  const commit = async (text) => {
    await writeFile(join(cwd, 'report.txt'), text);
    await git('add', 'report.txt');
    await git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-qm',
      'update',
    );
    return git('rev-parse', 'HEAD');
  };
  await git('init', '--quiet');
  const base = await commit('Base\n');
  const head = await commit('Candidate A\n');
  const run = async (...args) =>
    JSON.parse(
      (await execute(process.execPath, [cli, 'review', ...args], { cwd, env, timeout: 30000 }))
        .stdout,
    );
  const common = [
    '--base',
    base,
    '--task',
    'progress',
    '--scope',
    'Check progress after switching',
  ];
  const opts = [...common, '--role', 'ui', '--profile', 'pi'];
  const dispatch = async (...options) => {
    const preview = await run('preview', ...options);
    return run('send', ...options, '--confirm', preview.confirm);
  };
  const status = (...ids) => run('status', ...common, ...ids.flatMap((id) => ['--chat', id]));
  return {
    run,
    base,
    head,
    cwd,
    commit,
    dispatch,
    status,
    opts,
    common,
    requests,
    chats,
    env,
    onRead: (fn) => {
      beforeRead = fn;
    },
  };
}

function finish(view) {
  Object.assign(view.messages[0], { origin: 'human', runId: 'first' });
  view.runs = [
    { trigger: { kind: 'human', messageId: 'source' }, runId: 'first', status: 'succeeded' },
  ];
  view.messages.push({ id: 'answer', runId: 'first', role: 'assistant', text: 'Review response' });
}

test('review preview is local, binds the destination and patch, and replay recovers a pending input', async (t) => {
  const f = await setup(t);
  const preview = await f.run('preview', ...f.opts);
  assert.ok(preview.text.includes('+Candidate A'));
  assert.ok(!JSON.stringify(preview).includes(f.cwd));
  assert.ok(!JSON.stringify(preview).includes(f.env.HH_API_TOKEN));
  assert.equal(preview.head, f.head);
  const send = (opts = f.opts) => f.run('send', ...opts, '--confirm', preview.confirm);
  await assert.rejects(send(f.opts.map((a) => (a === 'ui' ? 'engineering' : a))), /changed/);
  f.env.HH_AGENT_ID = 'other';
  await assert.rejects(send(), /changed/);
  f.env.HH_AGENT_ID = 'test-agent';
  assert.equal(f.requests.length, 0);
  const first = await send();
  assert.deepEqual(await send(), first);
  const view = f.chats.get(first.conversationId);
  assert.equal(view.permission, 'ask');
  assert.equal(view.messages.length, 1);
  assert.equal(view.messages[0].text, preview.text);
  await f.commit('Candidate B\n');
  await assert.rejects(send(), /changed/);
  assert.equal(f.chats.size, 1);
});

test('review status keeps late results historical and separates roles, scopes and revisions', async (t) => {
  const f = await setup(t);
  const first = (await f.dispatch(...f.opts)).conversationId;
  const second = (await f.dispatch(...f.common, '--profile', 'pi', '--role', 'engineering'))
    .conversationId;
  finish(f.chats.get(second));
  const verdicts = async (...ids) => (await f.status(...ids)).reviews.map((r) => r.comparison);
  assert.deepEqual(await verdicts(first, second), ['no_result', 'same_patch']);
  assert.equal(
    (await f.run('status', ...f.common.slice(0, -1), 'Different scope', '--chat', second))
      .reviews[0].comparison,
    'recheck_needed',
  );
  await f.commit('Candidate B\n');
  const third = (await f.dispatch(...f.opts)).conversationId;
  finish(f.chats.get(third));
  finish(f.chats.get(first));
  const result = await f.status(first, second, third, third);
  assert.deepEqual(
    result.reviews.map((row) => row.comparison),
    ['historical', 'recheck_needed', 'same_patch'],
  );
  assert.equal(result.reviews[2].replyId, 'answer');
  assert.deepEqual(await verdicts(third, first), ['same_patch', 'historical']);
  f.chats.get(first).messages[0].createdAt = f.chats.get(third).messages[0].createdAt;
  assert.deepEqual(await verdicts(third, first), ['unknown', 'unknown']);
  assert.doesNotMatch(
    JSON.stringify(result),
    /Review response|Candidate A|Candidate B|Check progress/,
  );
});

test('later turns, missing chats, conflicting inputs and local edits cannot produce a match', async (t) => {
  const f = await setup(t);
  const id = (await f.dispatch(...f.opts)).conversationId;
  const v = f.chats.get(id);
  finish(v);
  const reply = v.messages[1];
  reply.runId = 'later';
  assert.equal((await f.status(id)).reviews[0].comparison, 'no_result');
  reply.runId = 'first';
  const incomplete = await f.status(id, 'unknown');
  assert.ok(incomplete.incomplete);
  assert.deepEqual(
    incomplete.reviews.map((row) => row.comparison),
    ['unknown', 'unknown'],
  );
  const original = v.messages[0].text;
  v.messages[0].text = original + ' changed';
  assert.equal((await f.status(id)).reviews[0].comparison, 'unknown');
  v.messages[0].text = original;
  f.onRead(() => writeFile(join(f.cwd, 'notes.txt'), 'private local text'));
  await assert.rejects(f.status(id), /candidate changed/);
  f.onRead(undefined);
  assert.equal((await f.status(id)).reviews[0].comparison, 'local_changes');
  await assert.rejects(f.run('preview', ...f.opts), /local changes/);
});

test('binary patches, oversize diffs and unsupported arguments stay local', async (t) => {
  const f = await setup(t);
  await f.commit(Buffer.from([0, 1, 2, 3]));
  await assert.rejects(f.run('preview', ...f.opts), /binary/);
  await f.commit('q'.repeat(25000));
  await assert.rejects(f.run('preview', ...f.opts), /patch size/);
  await assert.rejects(f.run('send', ...f.opts), /confirm/);
  await assert.rejects(f.run('preview', ...f.opts, '--allow-write'), /Unknown option/);
  assert.equal(f.requests.length, 0);
});
