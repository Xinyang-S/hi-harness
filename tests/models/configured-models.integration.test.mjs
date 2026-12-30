import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import {
  createRuntimeModelSettings,
  createSidechatTitleSettings,
} from '../../packages/runtime/dist/index.js';
const context = {
  scope: { tenantId: 'test', accountId: 'synthetic', agentId: 'pa' },
  principalId: 'synthetic',
  requestId: 'r',
  traceId: 't',
};
async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'hh-configured-'));
  const storage = await openSqliteStorage({ dataRoot: root });
  const keys = new Map();
  const secrets = {
    write: async (id, key) => keys.set(id, key),
    read: async (id) => keys.get(id),
    delete: async (id) => keys.delete(id),
  };
  const settings = createRuntimeModelSettings({ storage, secrets, providers: [], ...options });
  t.after(async () => {
    await settings.close();
    await storage.close();
    await rm(root, { recursive: true, force: true });
  });
  return { ...settings, storage, keys, secrets };
}
const draft = {
  expectedRevision: null,
  name: 'Team',
  endpoints: [{ protocol: 'responses', baseUrl: 'https://example.org/v1' }],
  apiKey: 'key-1',
  models: [{ name: 'Test', model: 'custom', metadataOverrides: { maxOutputTokens: 30 } }],
};
const target = { kind: 'codex', profileId: 'test', protocols: ['responses'] };
test('child UUID, stable identity, private binding, scoped reads, and guarded replacement', async (t) => {
  const { api, selection, registry, resolveMetadata, storage, keys, secrets } = await fixture(t);
  const saved = await api.saveConfiguredModelProvider(context, draft);
  assert.ok(!JSON.stringify(saved).includes('key-1'));
  const [model] = await registry.list(context, target);
  const ref = await selection(context, { ...model, reasoningEffort: 'low' });
  assert.equal(ref.reasoningEffort, 'low');
  await assert.rejects(selection(context, { ...ref, id: 'wrong' }), { code: 'conflict' });
  await assert.rejects(selection(context, { ...ref, accountProviderId: 'x' }), {
    code: 'invalid_request',
  });
  await assert.rejects(selection({ ...context, principalId: 'other' }, ref), { code: 'not_found' });
  await assert.rejects(
    api.save(context, {
      ...draft.endpoints[0],
      id: ref.configurationId,
      name: 'collision',
      model: 'test',
      expectedRevision: null,
      apiKey: 'temp',
    }),
    { code: 'conflict' },
  );
  assert.equal(keys.size, 1);
  const first = await registry.resolve(context, target, ref, 'chat');
  assert.equal(first.model.baseUrl, 'https://example.org/v1');
  assert.equal(first.beginRun, undefined);
  const update = {
    ...draft,
    id: saved.id,
    expectedRevision: saved.revision,
    models: [{ ...draft.models[0], id: ref.configurationId }],
    apiKey: 'key-2',
  };
  await assert.rejects(
    api.saveConfiguredModelProvider(context, {
      ...update,
      apiKey: undefined,
      endpoints: [{ protocol: 'responses', baseUrl: 'https://other.example' }],
    }),
    { code: 'invalid_request' },
  );
  const rotated = await api.saveConfiguredModelProvider(context, update);
  const second = await registry.resolve(context, target, ref, 'chat');
  assert.equal(first.model.provider, second.model.provider);
  assert.notEqual(first.bindingFingerprint, second.bindingFingerprint);
  assert.equal(second.model.apiKey, 'key-2');
  const title = createSidechatTitleSettings(storage, async () => ({
    options: [{ selection: { model: model.id, configurationId: model.configurationId } }],
  }));
  await title(context, { model: { configurationId: ref.configurationId, model: 'custom' } });
  await assert.rejects(api.deleteConfiguredModelProvider(context, saved.id, rotated.revision), {
    code: 'conflict',
  });
  await assert.rejects(
    api.saveConfiguredModelProvider(context, {
      ...update,
      expectedRevision: rotated.revision,
      models: [{ ...update.models[0], model: 'new' }],
    }),
    { code: 'conflict' },
  );
  secrets.read = () => assert.fail('metadata read requested a secret');
  assert.equal(
    (await resolveMetadata(context, { configurationId: ref.configurationId, model: ref.id }))
      .maxOutputTokens,
    30,
  );
  await title(context, { model: null });
  await api.deleteConfiguredModelProvider(context, saved.id, rotated.revision);
  assert.equal(keys.size, 0);
});
test('all four native protocols use the selected endpoint, auth and output capacity', async (t) => {
  const { api, complete } = await fixture(t);
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({
      url: req.url,
      headers: req.headers,
      body: chunks.length ? JSON.parse(Buffer.concat(chunks)) : null,
    });
    const response =
      req.method === 'GET'
        ? req.url.includes('v1beta')
          ? { models: [{ name: 'models/custom', inputTokenLimit: 123 }] }
          : { data: [{ id: 'custom', max_input_tokens: 123, context_length: 123 }] }
        : req.url.endsWith('/responses')
          ? {
              status: 'completed',
              output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
            }
          : req.url.endsWith('/messages')
            ? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }
            : req.url.endsWith(':generateContent')
              ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'ok' }] } }] }
              : { choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] };
    res.end(JSON.stringify(response));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/team';
  for (const [protocol, path, header] of [
    ['responses', '/v1/responses', 'authorization'],
    ['chat-completions', '/v1/chat/completions', 'authorization'],
    ['anthropic-messages', '/v1/messages', 'x-api-key'],
    ['gemini', '/v1beta/models/custom:generateContent', 'x-goog-api-key'],
  ]) {
    const endpoint = { baseUrl: base + (protocol === 'gemini' ? '/v1beta' : '/v1'), protocol };
    const saved = await api.saveConfiguredModelProvider(context, {
      ...draft,
      endpoints: [endpoint],
    });
    const input = { providerConfigId: saved.id, protocol };
    await assert.rejects(api.discoverProviderCatalog(context, { ...input, baseUrl: base }), {
      code: 'invalid_request',
    });
    const result = await api.discoverProviderCatalog(context, input);
    assert.equal(result.models.length, 1);
    assert.equal(
      requests.at(-1).url,
      protocol === 'gemini' ? '/team/v1beta/models?pageSize=200' : '/team/v1/models',
    );
    assert.deepEqual(await api.testProviderEndpoint(context, { ...input, model: 'custom' }), {
      ok: true,
    });
    assert.equal(
      await complete(context, {
        configurationId: saved.models[0].id,
        model: 'custom',
        prompt: 'hi',
        signal: AbortSignal.timeout(1000),
        maxOutputTokens: 100,
      }),
      'ok',
    );
    const { body, url, headers } = requests.at(-1);
    assert.equal(url, '/team' + path);
    assert.equal(headers[header], header === 'authorization' ? 'Bearer key-1' : 'key-1');
    assert.equal(
      body.max_output_tokens ?? body.max_tokens ?? body.generationConfig.maxOutputTokens,
      30,
    );
  }
});
