import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { personaChange } from '../dist/persona-command.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const preview = ['preview', '--text-stdin'];
const apply = (review) => ['apply', '--review', review, '--text-stdin'];
const never = 'do-not-print';
const instructions = 'First\r\nExplain tradeoffs.\r\nLast\r\n';
const revised = 'First\r\n简洁地解释。🧩\r\nLast\r\n';

function run(url, args, input = '', agent = 'pa') {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [cli, 'persona', ...args],
      {
        timeout: 12000,
        env: { ...process.env, HH_URL: url, HH_API_TOKEN: never, HH_AGENT_ID: agent },
      },
      (error, stdout, stderr) => {
        try {
          assert.doesNotMatch(stdout + stderr, /do-not-print/);
          if (error) {
            assert.equal(stdout, '');
            assert.equal(error.code, 1);
            reject(new Error(stderr));
          } else {
            assert.equal(stderr, '');
            assert.doesNotMatch(stdout, /[\u0085\u009b\u202e\u2069]/);
            resolve(args.includes('--help') ? stdout : JSON.parse(stdout));
          }
        } catch (problem) {
          reject(problem);
        }
      },
    );
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') reject(error);
    });
    child.stdin.end(input);
  });
}

async function serve(t) {
  const state = {
    requests: 0,
    writes: 0,
    identity: { tenantId: 'tenant', accountId: 'account', principalId: 'user' },
    doc: { file: 'agent', text: instructions, configuredSoul: never, profileEntries: [never] },
  };
  const server = createServer(async (req, res) => {
    state.requests++;
    assert.equal(req.headers.authorization, 'Bearer ' + never);
    assert.equal(req.headers['x-agent-id'], state.agent ?? 'pa');
    const send = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (state.denied)
      return send({ error: { message: never, code: never, requestId: never } }, 403);
    if (req.url === '/v1/me') {
      assert.equal(req.method, 'GET');
      return send(state.identity);
    }
    assert.equal(req.url, '/v1/chat/memory/agent');
    if (req.method === 'GET') return send(state.doc);
    assert.equal(req.method, 'POST');
    state.writes++;
    let data = '';
    req.setEncoding('utf8');
    for await (const chunk of req) data += chunk;
    state.input = JSON.parse(data);
    if (state.conflict) return send({ error: { message: never } }, 409);
    state.doc = { ...state.doc, text: state.input.text, updatedAt: '2026-12-01T00:00:00Z' };
    if (state.disconnect) return res.destroy();
    send(state.otherResult ?? state.doc);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  state.url = 'http://127.0.0.1:' + server.address().port;
  return state;
}

test('show, preview and apply preserve Unicode and exact endings, excluding external instructions', async (t) => {
  const s = await serve(t);
  const target = {
    accountId: 'account',
    agentId: 'pa',
    file: 'AGENT.md',
    hasSeparateInstructions: true,
  };
  assert.deepEqual(await run(s.url, ['show']), {
    ...target,
    source: 'template',
    text: instructions,
  });
  const doc = await run(s.url, preview, '\ufeff' + revised);
  assert.match(doc.review, /^[a-f0-9]{64}$/);
  assert.deepEqual(doc, {
    ...target,
    originalLength: instructions.length,
    replacementLength: revised.length,
    review: doc.review,
    change: {
      firstLine: 2,
      before: 'Explain tradeoffs.\r\n',
      after: '简洁地解释。🧩\r\n',
      unchangedLinesAfter: 1,
    },
  });
  assert.equal(s.writes, 0);
  assert.deepEqual(await run(s.url, apply(doc.review), revised), {
    ...target,
    saved: true,
    length: revised.length,
  });
  assert.deepEqual(s.input, { text: revised, expectedText: instructions });
  assert.deepEqual(await run(s.url, ['show']), { ...target, source: 'saved', text: revised });
  const unchanged = await run(s.url, preview, revised);
  assert.equal(unchanged.review, null);
  assert.equal(unchanged.change, null);
  await assert.rejects(run(s.url, apply(doc.review), revised), /preview again/);
  assert.equal(s.writes, 1);
});

test('changing the target, account, original text or replacement invalidates a review without a write', async (t) => {
  const first = await serve(t);
  const second = await serve(t);
  const { review } = await run(first.url, preview, revised);
  const save = (input = revised) => run(first.url, apply(review), input, first.agent);
  await assert.rejects(run(second.url, apply(review), revised), /preview again/);
  await assert.rejects(save(revised.slice(0, -1)), /preview again/);
  first.agent = 'another';
  await assert.rejects(save(), /preview again/);
  first.agent = 'pa';
  for (const key of ['tenantId', 'accountId', 'principalId']) {
    const id = first.identity[key];
    first.identity[key] = 'other';
    await assert.rejects(save(), /preview again/);
    first.identity[key] = id;
  }
  first.doc.text += 'Concurrent edit';
  await assert.rejects(save(), /preview again/);
  assert.equal(first.writes + second.writes, 0);
});

test('honor a server-side conflict and treat a lost acknowledgment as unconfirmed without auto-retry', async (t) => {
  const s = await serve(t);
  const { review } = await run(s.url, preview, revised);
  s.conflict = true;
  await assert.rejects(run(s.url, apply(review), revised), /preview again/);
  assert.equal(s.doc.text, instructions);
  assert.equal(s.writes, 1);
  s.conflict = false;
  s.disconnect = true;
  await assert.rejects(run(s.url, apply(review), revised), /Check hh persona show/);
  assert.equal((await run(s.url, ['show'])).text, revised);
  assert.equal(s.writes, 2);
});

test('suppress error details and decline inconsistent accounts, files and save receipts', async (t) => {
  const s = await serve(t);
  s.denied = true;
  await assert.rejects(run(s.url, ['show']), /HTTP 403/);
  s.denied = false;
  s.identity.principalId = '';
  await assert.rejects(run(s.url, ['show']), /verify the signed-in account/);
  s.identity.principalId = 'user';
  s.doc.file = 'user';
  await assert.rejects(run(s.url, preview, revised), /verify AGENT.md/);
  s.doc.file = 'agent';
  const { review } = await run(s.url, preview, revised);
  s.otherResult = { ...s.doc, text: never };
  await assert.rejects(run(s.url, apply(review), revised), /Check hh persona show/);
  assert.equal(s.writes, 1);
});

test('bound replacement by UTF-16 units, escape terminal controls and refuse ambiguous input before requests', async (t) => {
  const s = await serve(t);
  assert.match(await run(s.url, ['--help']), /hh persona apply --review ID --text-stdin/);
  for (const args of [
    ['show', '--text-stdin'],
    ['preview'],
    [...preview, '--text-stdin'],
    apply(never),
    ['apply', '--text-stdin'],
    ['show', never],
    ['preview', '--text-stdin', '--'],
  ])
    await assert.rejects(run(s.url, args, revised), /Invalid persona/);
  await assert.rejects(run(s.url, ['show'], '', ''), /HH_AGENT_ID/);
  for (const input of [
    '',
    ' \t\n',
    Buffer.from([0xff]),
    'a\0b',
    'x'.repeat(7999) + '🧩',
    'a'.repeat(24004),
  ])
    await assert.rejects(run(s.url, preview, input), /UTF-8/);
  assert.equal(s.requests, 0);
  const large = '字'.repeat(8000);
  assert.equal((await run(s.url, preview, large)).change.after, large);
  const controls = 'A\u0085\u009b\u202e\u2069B';
  assert.equal((await run(s.url, preview, controls)).change.after, controls);
  assert.equal(s.writes, 0);
});

test('line preview gives an exact splice for insertion, deletion and line endings', () => {
  const samples = ['', '\n', 'a', 'a\n', 'a\r\n', 'a\r\nb\n', 'a\nb\nc\n', 'a\na\na\n', '\n\nz\n'];
  for (const original of samples)
    for (const next of samples) {
      const d = personaChange(original, next);
      const lines = original.split(/(?<=\n)/);
      const first = lines.slice(0, d.firstLine - 1).join('');
      const last = lines.slice(lines.length - d.unchangedLinesAfter).join('');
      assert.equal(first + d.before + last, original);
      assert.equal(first + d.after + last, next);
    }
});
