import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { createDebugExecution, debugContext } from '../../packages/conversations/dist/debug.js';
import { createPluginHost } from '../../packages/plugin-sdk/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { testDirectory } from '../support/test-directory.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../../packages/client-sdk/dist/cli.js', import.meta.url));

test('terminal catalog and bilingual previews leave chat and goals unchanged', async (t) => {
  const root = await testDirectory('hh-cli-idea-');
  const token = randomUUID();
  const config = readConfig(
    {},
    {
      version: 1,
      logLevel: 'silent',
      storage: { dataRoot: root },
      gateway: { port: 0 },
      accounts: [{ tenantId: 'test', accountId: 'owner', token }],
    },
    { cwd: root },
  );
  const service = await startRuntimeService(config, {
    context: debugContext,
    createExecution: ({ storage }) => createDebugExecution(storage, 0),
  });
  t.after(() => service.stop());
  const gateway = createGatewayClient({ baseUrl: service.url, token });
  const client = createChatClient({
    request: (path, method, body) => gateway.request(method, path, body),
  });
  const execute = async (args, key = token) => {
    const result = await run(process.execPath, [cli, 'idea', ...args], {
      env: { ...process.env, HH_URL: service.url, HH_API_TOKEN: key, HH_AGENT_ID: '' },
      timeout: 20000,
    });
    return JSON.parse(result.stdout);
  };
  await gateway.main();
  const before = await gateway.snapshot();
  const goals = await client.goals();
  const catalog = await execute(['list']);
  assert.equal(catalog.locale, 'en');
  assert.ok(catalog.ideas.length >= 8);
  assert.ok(catalog.ideas.some(({ id }) => id === 'daily-plan'));
  assert.ok(!catalog.ideas.some(({ id }) => id === 'connect-apps' || id === 'goal'));
  assert.doesNotMatch(JSON.stringify(catalog), /activationId|\{agent\}|sourceKey/);
  const chinese = await execute(['list', '--group', 'projects', '--locale', 'zh-CN']);
  assert.ok(
    chinese.ideas.every((item) => item.group === 'projects' && /\p{Script=Han}/u.test(item.title)),
  );
  assert.deepEqual(chinese.ideas.find((item) => item.id === 'github-pr-review').required, [
    'repository',
  ]);
  const result = await execute(['preview', 'daily-plan']);
  assert.ok(result.draft);
  assert.doesNotMatch(result.draft, /\p{Script=Han}/u);
  const review = await execute([
    'preview',
    'github-pr-review',
    '--repository',
    'example/team',
    '--locale',
    'zh-CN',
    '--timezone',
    'Asia/Shanghai',
    '--schedule',
    'Weekdays at 10',
  ]);
  assert.match(review.draft, /\p{Script=Han}/u);
  for (const field of ['https://github.com/example/team', 'Asia/Shanghai', 'Weekdays at 10'])
    assert.ok(review.draft.includes(field));
  const { ideas } = await client.bundledIdeas();
  const original = ideas.find((item) => item.id === 'daily-plan');
  await assert.rejects(
    client.previewIdea({ ...original, activationId: randomUUID() }, randomUUID(), {}, 'en'),
    (error) => error.status === 404,
  );
  await assert.rejects(
    execute(['list'], randomUUID()),
    (error) => error.code === 1 && !error.stdout && /Access denied/.test(error.stderr),
  );
  await assert.rejects(
    execute(['preview', 'connect-apps']),
    (error) => error.code === 1 && !error.stdout,
  );
  assert.deepEqual((await gateway.snapshot()).messages, before.messages);
  assert.deepEqual(await client.goals(), goals);
});

test('catalog reads return isolated definitions without preparing ideas, crossing assistants or including development trials', async (t) => {
  const storage = await openSqliteStorage({ dataRoot: await testDirectory('hh-catalog-') });
  const host = createPluginHost({ storage });
  t.after(async () => {
    await host.close();
    await storage.close();
  });
  let preparations = 0;
  const register = (id, options) =>
    host.register({
      definition: {
        manifest: {
          id,
          kind: 'extension',
          version: '1.0.0',
          contractVersion: 1,
          implementation: 'implemented',
          capabilities: ['ideas:register'],
        },
        async create(api) {
          api.ideas.register(
            {
              id: 'example',
              placements: ['ideas'],
              icon: 'ideas',
              order: 0,
              defaultLocale: 'en',
              copy: { title: 'Read me', description: 'Before starting' },
            },
            async () => {
              preparations++;
              return { draft: 'Start' };
            },
          );
        },
      },
      grants: ['ideas:register'],
      ...options,
    });
  register('sample-ideas', {});
  register('trial-ideas', {
    developmentTrial: { sourceFingerprint: 'demo' },
    defaults: { enabled: true },
  });
  const context = {
    scope: { tenantId: 'local', accountId: 'alice', agentId: 'first' },
    principalId: 'alice',
    requestId: 'test',
    traceId: 'test',
  };
  assert.deepEqual(await host.bundledIdeas(context), []);
  await host.enable(context, 'sample-ideas');
  const initial = await host.bundledIdeas(context);
  assert.deepEqual(
    initial.map((item) => item.pluginId),
    ['sample-ideas'],
  );
  assert.ok(
    (await host.ui(context, 'desktop')).ideas.some((item) => item.pluginId === 'trial-ideas'),
  );
  initial[0].copy.title = 'Changed';
  assert.equal((await host.bundledIdeas(context))[0].copy.title, 'Read me');
  assert.deepEqual(
    await host.bundledIdeas({ ...context, scope: { ...context.scope, agentId: 'second' } }),
    [],
  );
  await host.disable(context, 'sample-ideas');
  assert.deepEqual(await host.bundledIdeas(context), []);
  assert.equal(preparations, 0);
});
