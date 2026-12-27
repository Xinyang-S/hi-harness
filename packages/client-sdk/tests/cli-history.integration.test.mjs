import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const execute = promisify(execFile);
const token = 'history-fixture-token';
const item = {
  title: 'Rollout notes',
  cwd: 'C:\\private\\Cedar',
  nativeSessionId: 'native-1',
  nativeSessionVersion: 'revision-1',
  updatedAt: 1722000000000,
};
const profile = ['--profile', 'work'];

async function host(t) {
  const state = {
    scope: { tenantId: 'test', accountId: 'account', agentId: 'selected' },
    sources: [
      { profileId: 'work', kind: 'codex' },
      { profileId: 'home', kind: 'pi' },
      { profileId: 'offline', kind: 'dsh' },
    ],
    page: { items: [{ ...item }], supportsTranscript: true, nextCursor: 'more' },
    saved: {
      conversationId: 'side',
      purpose: 'history',
      profileId: 'work',
      nativeSessionId: 'native-1',
      messages: [{ text: 'private transcript' }],
    },
    reads: [],
    writes: [],
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (value, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (req.headers.authorization !== 'Bearer ' + token) return send({}, 401);
    if (url.pathname === '/v1/status') return send({ scope: state.scope });
    if (req.headers['x-agent-id'] !== state.scope.agentId) return send({}, 403);
    if (url.pathname === '/v1/chat/history-sources') return send(state.sources);
    if (url.pathname === '/v1/chat/history-sessions') {
      state.reads.push(Object.fromEntries(url.searchParams));
      if (url.searchParams.get('profileId') === 'offline')
        return send({ error: { code: 'unavailable', message: 'private error' } }, 503);
      return send(state.page);
    }
    if (url.pathname === '/v1/chat/history-sessions/resume' && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      state.writes.push(JSON.parse(Buffer.concat(chunks)));
      return send(state.saved);
    }
    send({}, 404);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  async function run(...args) {
    const { stdout } = await execute(process.execPath, [cli, 'history', ...args], {
      env: {
        ...process.env,
        HH_URL: 'http://127.0.0.1:' + server.address().port,
        HH_API_TOKEN: token,
        HH_AGENT_ID: '',
      },
      timeout: 8000,
    });
    return JSON.parse(stdout);
  }
  return { state, run };
}

test('only selected sources are queried, keeping successful pages and no raw provider error', async (t) => {
  const { state, run } = await host(t);
  await assert.rejects(
    run('list', ...profile, '--profile', 'offline', '--project', 'ced', '--query', 'r & d'),
    (err) => {
      assert.equal(err.code, 1);
      assert.equal(err.stderr, '');
      assert.doesNotMatch(err.stdout, /private|native-1|revision-1/);
      const { pages, status } = JSON.parse(err.stdout);
      assert.equal(status, 'incomplete');
      assert.equal(pages[0].items[0].project, 'Cedar');
      assert.equal(pages[0].items[0].title, 'Rollout notes');
      assert.equal(pages[0].nextCursor, 'more');
      assert.equal(pages[1].status, 'unavailable');
      return true;
    },
  );
  assert.deepEqual(state.reads.map((q) => q.profileId).sort(), ['offline', 'work']);
  assert.ok(state.reads.every((q) => q.query === 'r & d' && q.limit === '100'));
  assert.deepEqual(state.writes, []);
});

test('a project filter preserves the cursor on a page with no matches and directory disclosure requires opt-in', async (t) => {
  const { run } = await host(t);
  const empty = await run('list', ...profile, '--project', 'other');
  assert.deepEqual(empty.pages[0].items, []);
  assert.equal(empty.pages[0].nextCursor, 'more');
  const shown = await run('list', ...profile, '--show-paths');
  assert.equal(shown.pages[0].items[0].cwd, item.cwd);
});

test('open re-reads the chosen source, writes only its reviewed metadata and omits transcripts', async (t) => {
  const { state, run } = await host(t);
  const { selection } = (await run('list', ...profile)).pages[0].items[0];
  const opened = await run('open', ...profile, '--selection', selection);
  assert.deepEqual(opened, {
    status: 'opened',
    profileId: 'work',
    kind: 'codex',
    conversationId: 'side',
    summaryOnly: false,
  });
  assert.equal(state.reads.length, 2);
  const { updatedAt, ...input } = item;
  assert.deepEqual(state.writes, [{ profileId: 'work', ...input }]);
  state.saved.nativeSessionId = 'different';
  await assert.rejects(run('open', ...profile, '--selection', selection), {
    code: 1,
    stdout: /open_unconfirmed/,
  });
  assert.equal(state.writes.length, 2);
});

test('moving a session, changing its version, switching account or switching Agent invalidates the previous selection', async (t) => {
  const { state, run } = await host(t);
  const { selection } = (await run('list', ...profile)).pages[0].items[0];
  const open = () =>
    assert.rejects(run('open', ...profile, '--selection', selection), {
      stderr: /Selection missing or changed/,
    });
  state.page.items = [{ ...item, cwd: 'D:\\other\\Cedar' }];
  await open();
  state.page.items = [{ ...item, nativeSessionVersion: 'revision-2' }];
  await open();
  state.page.items = [{ ...item }];
  state.scope.accountId = 'other';
  await open();
  state.scope.accountId = 'account';
  state.scope.agentId = 'agent-b';
  await open();
  state.scope.agentId = 'selected';
  state.page.supportsTranscript = false;
  await open();
  state.sources = [];
  await assert.rejects(run('open', ...profile, '--selection', selection), {
    stderr: /Unknown or ambiguous/,
  });
  assert.deepEqual(state.writes, []);
});

test('ambiguous pages, stuck cursors and conflicting flags cannot create a binding', async (t) => {
  const { state, run } = await host(t);
  await assert.rejects(run('list', ...profile, '--cursor', 'more'), {
    code: 1,
    stdout: /incomplete/,
  });
  state.page.items = [item, item];
  await assert.rejects(run('list', ...profile), { code: 1, stdout: /incomplete/ });
  for (const args of [
    ['list', ...profile, ...profile],
    ['list', ...profile, '--profile', 'home', '--cursor', 'next'],
    ['open', ...profile, '--selection', '1'.repeat(32), '--selection', '2'.repeat(32)],
    ['open', ...profile, '--selection', '1'.repeat(32), '--cwd', 'fake'],
  ])
    await assert.rejects(run(...args), { code: 1 });
  assert.equal(state.reads.length, 2);
  assert.deepEqual(state.writes, []);
});
