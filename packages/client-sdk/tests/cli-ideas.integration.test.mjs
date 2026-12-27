import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ideaCommand } from '../dist/cli-ideas.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const run = promisify(execFile);
const plain = {
  pluginId: 'hh-ideas',
  activationId: 'private-activation',
  id: 'plan',
  group: 'daily',
  placements: ['ideas'],
  defaultLocale: 'en',
  icon: 'calendar',
  order: 2,
  copy: { title: 'Plan with {agent}', description: 'Decide what comes first' },
};
const repo = { ...plain, id: 'review', group: 'projects', form: 'github-pr-review', order: 1 };
const blocked = [
  { ...plain, id: 'action', action: { kind: 'navigate', target: 'connections' } },
  { ...plain, id: 'manual', form: 'goal' },
  { ...plain, id: 'selector', selector: 'project' },
  { ...plain, id: 'suggestion', group: 'suggested' },
  { ...plain, id: 'starter', placements: ['starters'] },
  { ...plain, id: 'external', pluginId: 'another' },
];

test('list and preview reject invalid options before opening the client', async () => {
  let calls = 0;
  for (const [command, ...args] of [
    ['start', 'review'],
    ['preview'],
    ['preview', 'a/b'],
    ['preview', 'a', 'b'],
    ['list', '--locale', 'en', '--locale', 'en'],
    ['list', '--locale', 'fr'],
    ['list', '--group', 'suggested'],
    ['list', '--repository', 'owner/repo'],
    ['preview', 'review', '--group', 'daily'],
    ['preview', 'review', '--schedule', '2pm'],
    ['preview', 'review', '--repository', 'owner/..'],
    ['preview', 'review', '--repository', 'https://other.test/a/b'],
    ['preview', 'review', '--repository', 'owner/repo', '--timezone', 'Mars/Local'],
    ['preview', 'review', '--repository', 'owner/repo', '--schedule', '\ndaily'],
    ['preview', 'review', '--repository', 'owner/repo', '--schedule', '\u202etext'],
    ['preview', 'review', '--repository', 'owner/repo', '--schedule', 'a'.repeat(101)],
    ['preview', 'review', '--allow=all'],
  ])
    await assert.rejects(
      ideaCommand(command, args, () => {
        calls++;
      }),
      /^Error: Usage: hh idea list/,
    );
  assert.equal(calls, 0);
});

test('only supported prompts from the built-in provider are previewable', async () => {
  let calls = 0;
  const client = () => ({
    bundledIdeas: async () => ({
      ideas: [{ ...plain, pluginId: 'spoof' }, plain, ...blocked, repo],
    }),
    previewIdea: async () => {
      calls++;
    },
  });
  const { ideas } = await ideaCommand('list', [], client);
  assert.deepEqual(
    ideas.map(({ id }) => id),
    ['review', 'plan'],
  );
  assert.equal(ideas[1].title, 'Plan with your assistant');
  for (const { id } of blocked)
    await assert.rejects(ideaCommand('preview', [id], client), /Idea unavailable/);
  await assert.rejects(ideaCommand('preview', ['review'], client), /Check the fields/);
  await assert.rejects(
    ideaCommand('preview', ['plan', '--repository', 'owner/repo'], client),
    /Check the fields/,
  );
  assert.equal(calls, 0);
});

test('rejects ambiguous catalog entries and unsafe output without exposing response content', async () => {
  const unavailable = /^Error: Could not read the idea catalog or prepare the draft\.$/;
  for (const ideas of [
    [plain, plain],
    [{ ...plain, activationId: 'bad\nid' }],
    [{ ...plain, copy: { ...plain.copy, title: '\x1b[34mprivate' } }],
    [{ ...plain, copy: { ...plain.copy, description: '\u202eprivate' } }],
    null,
  ]) {
    await assert.rejects(
      ideaCommand('list', [], () => ({ bundledIdeas: async () => ({ ideas }) })),
      unavailable,
    );
  }
  for (const result of [
    { draft: '\x1b[34mprivate' },
    { draft: 'bad', extra: 'private' },
    { draft: '\u202eprivate' },
    { items: [] },
    null,
  ]) {
    await assert.rejects(
      ideaCommand('preview', ['plan'], () => ({
        bundledIdeas: async () => ({ ideas: [plain] }),
        previewIdea: async () => result,
      })),
      unavailable,
    );
  }
});

test('the CLI checks the selected assistant for each preview and never retries as a send', async (t) => {
  const requests = [];
  let stale = false;
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
    requests.push({
      method: request.method,
      path: request.url,
      auth: request.headers.authorization,
      agent: request.headers['x-agent-id'],
      body,
    });
    response.setHeader('content-type', 'application/json');
    if (request.method === 'GET') return response.end(JSON.stringify({ ideas: [repo] }));
    if (stale) {
      response.statusCode = 409;
      return response.end(
        JSON.stringify({ error: { code: 'conflict', message: 'private failure detail' } }),
      );
    }
    response.end(JSON.stringify({ draft: 'Use\nthese settings' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const invoke = (...args) =>
    run(process.execPath, [cli, 'idea', ...args], {
      env: {
        ...process.env,
        HH_URL: 'http://127.0.0.1:' + server.address().port,
        HH_AGENT_ID: 'assistant',
        HH_API_TOKEN: 'private-token',
      },
      timeout: 15000,
    });
  const help = await invoke('--help');
  assert.match(help.stdout, /hh idea preview/);
  const preview = () =>
    invoke(
      'preview',
      'review',
      '--repository',
      'https://github.com/example/repo/',
      '--locale',
      'zh-CN',
      '--schedule',
      '每天',
      '--timezone',
      'Asia/Shanghai',
    );
  const { stdout } = await preview();
  assert.equal(JSON.parse(stdout).draft, 'Use\nthese settings');
  assert.doesNotMatch(stdout, /private/);
  stale = true;
  await assert.rejects(
    preview(),
    (error) =>
      error.code === 1 &&
      !error.stdout &&
      !error.stderr.includes('private') &&
      error.stderr.includes('list the ideas again'),
  );
  const catalog = ['GET', '/v1/plugins/ideas'];
  const draft = ['POST', '/v1/plugins/hh-ideas/ideas/review/start'];
  assert.deepEqual(
    requests.map(({ method, path }) => [method, path]),
    [catalog, draft, catalog, draft],
  );
  for (const { auth, agent, body } of requests) {
    assert.equal(auth, 'Bearer private-token');
    assert.equal(agent, 'assistant');
    if (body) {
      assert.match(body.requestId, /^[a-f0-9-]{36}$/);
      assert.deepEqual(body, {
        previewOnly: true,
        locale: 'zh-CN',
        activationId: repo.activationId,
        requestId: body.requestId,
        selection: {
          repository: 'https://github.com/example/repo',
          schedule: '每天',
          timezone: 'Asia/Shanghai',
        },
      });
    }
  }
  assert.notEqual(requests[1].body.requestId, requests[3].body.requestId);
});
