import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { isDirectAccessRouteAllowed } from '../../packages/gateway/dist/index.js';
import { createRuntimeModelSettings } from '../../packages/runtime/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';

const context = {
  scope: { tenantId: 'sample', accountId: 'test', agentId: 'pa' },
  principalId: 'owner',
  requestId: 'test',
  traceId: 'trace',
};
const input = {
  baseUrl: 'https://provider.example.test/v1',
  protocol: 'chat-completions',
  models: ['alpha', 'beta'],
  apiKey: 'synthetic-key',
};

async function fixture(t, failAfter) {
  const root = await mkdtemp(join(tmpdir(), 'hh-provider-batch-'));
  const storage = await openSqliteStorage({ dataRoot: root });
  const values = new Map();
  const settings = createRuntimeModelSettings({
    storage,
    secrets: {
      async read() {
        assert.fail('Batch creation must never read existing credentials');
      },
      async write(id, value) {
        values.set(id, value);
        if (values.size === failAfter) throw new Error(value);
      },
      async delete(id) {
        values.delete(id);
      },
    },
    providers: [],
    assertUnused: async () => {},
  });
  t.after(async () => {
    await settings.close();
    await storage.close();
    await rm(root, { recursive: true, force: true });
  });
  return { api: settings.api, values };
}

test('a batch preserves existing configurations and creates independent credentials only for additions', async (t) => {
  const { api, values } = await fixture(t);
  const existing = await api.save(context, {
    baseUrl: input.baseUrl,
    protocol: input.protocol,
    id: randomUUID(),
    expectedRevision: null,
    name: 'Original',
    model: 'alpha',
    apiKey: 'old-value',
  });
  assert.deepEqual(
    await api.addProviderModels(context, {
      ...input,
      baseUrl: input.baseUrl + '/',
      models: ['alpha', 'beta', 'gamma', 'beta'],
    }),
    { added: 2, skipped: 2 },
  );
  const rows = await api.list(context);
  assert.deepEqual(
    rows.find((row) => row.id === existing.id),
    existing,
  );
  assert.deepEqual([...values.values()], ['old-value', input.apiKey, input.apiKey]);
  assert.ok(!JSON.stringify(rows).includes(input.apiKey));
  const beta = rows.find((row) => row.model === 'beta');
  await api.remove(context, beta.id, beta.revision);
  assert.deepEqual([...values.values()], ['old-value', input.apiKey]);
  assert.deepEqual(await api.list({ ...context, principalId: 'other' }), []);
});

test('racing batches recheck the model IDs inside the write transaction', async (t) => {
  const { api, values } = await fixture(t);
  const results = await Promise.all([
    api.addProviderModels(context, input),
    api.addProviderModels(context, input),
  ]);
  assert.equal(
    results.reduce((count, result) => count + result.added, 0),
    2,
  );
  assert.equal(values.size, 2);
  assert.equal((await api.list(context)).length, 2);
  assert.deepEqual(
    await api.addProviderModels(context, {
      baseUrl: input.baseUrl,
      protocol: 'responses',
      models: ['alpha'],
    }),
    { added: 1, skipped: 0 },
  );
  assert.equal(values.size, 2);
});

test('a failed second credential write rolls back the entire batch and cleans every attempted key', async (t) => {
  const { api, values } = await fixture(t, 2);
  await assert.rejects(api.addProviderModels(context, input), {
    code: 'unavailable',
    message: 'Could not add provider models',
  });
  assert.equal(values.size, 0);
  assert.deepEqual(await api.list(context), []);
});

test('the gateway accepts explicit model IDs only on the local configuration API', async (t) => {
  assert.equal(isDirectAccessRouteAllowed('POST', '/v1/model-configurations/add-models'), false);
  const root = await mkdtemp(join(tmpdir(), 'hh-model-gateway-'));
  const accounts = ['one', 'two'].map((accountId) => ({
    accountId,
    tenantId: 'test',
    token: randomUUID(),
  }));
  const config = readConfig(
    {},
    { version: 1, logLevel: 'silent', storage: { dataRoot: root }, gateway: { port: 0 }, accounts },
  );
  const service = await startRuntimeService(config);
  t.after(async () => {
    await service.stop();
    await rm(root, { recursive: true, force: true });
  });
  const [alice, bob] = accounts.map(({ token }) => {
    const gateway = createGatewayClient({ baseUrl: service.url, token });
    return createChatClient({
      request: (path, method, body) => gateway.request(method, path, body),
    });
  });
  for (const change of [
    { models: [] },
    { models: Array(51).fill('a') },
    { models: ['a', 'b\nc'] },
    { protocol: 'invalid' },
    { baseUrl: 'https://user:pass@example.test' },
    { baseUrl: 'https://example.test/?token=a' },
    { configurationId: randomUUID() },
    { apiKey: 'contains spaces' },
  ])
    await assert.rejects(alice.addProviderModels({ ...input, ...change }), { status: 400 });
  assert.deepEqual(await alice.modelConfigurations(), []);
  assert.deepEqual(await alice.addProviderModels(input), { added: 2, skipped: 0 });
  assert.deepEqual(await alice.addProviderModels(input), { added: 0, skipped: 2 });
  const models = await alice.modelConfigurations();
  assert.equal(models.length, 2);
  assert.ok(
    models.every(
      (row) => row.hasApiKey && row.name === row.model && row.protocol === input.protocol,
    ),
  );
  assert.ok(!JSON.stringify(models).includes(input.apiKey));
  assert.deepEqual(await bob.modelConfigurations(), []);
});
