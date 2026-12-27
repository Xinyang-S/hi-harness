import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { createRuntimeConversationService } from '../../packages/conversations/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';
import { createMemoryService } from '../../packages/memory/dist/generation.js';
import { openMemorySqlite } from '../support/memory-sqlite.mjs';

const context = {
  scope: { tenantId: 'local', accountId: 'owner', agentId: 'review' },
  principalId: 'owner',
  requestId: 'restore',
  traceId: 'restore',
};

test('memory history distinguishes complete edits from previews and appends a revision-checked restore', async (t) => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'hh-history-'));
  const storage = await openMemorySqlite({ dataRoot });
  const memoryWiki = createMemoryService(storage, {
    model: 'manual',
    contextWindow: 128000,
    generate: async () => assert.fail('unexpected model call'),
  });
  const { conversations } = createRuntimeConversationService({
    storage,
    runtimes: { list: () => [], historySources: () => [] },
  });
  const gateway = await startGateway(
    { host: '127.0.0.1', port: 0 },
    {
      conversations,
      services: { memoryWiki },
      authenticate: async () => context,
      status: { protocolVersion: 1, persistence: 'sqlite', execution: 'external' },
    },
  );
  t.after(async () => {
    await gateway.close();
    await storage.close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  const transport = createGatewayClient({ baseUrl: gateway.url, token: 'synthetic-history-token' });
  const client = createChatClient({
    request: (path, method = 'GET', input) => transport.request(method, path, input),
  });
  const content = 'A'.repeat(1200);
  const first = await client.createMemoryEntry({
    type: 'experience',
    title: 'Release plan',
    content,
    applicability: 'workspace',
    certainty: 'confirmed',
  });
  const id = first.memoryId;
  const second = await client.updateMemoryEntry(id, first.revision, {
    content: 'x'.repeat(1199) + '🚀end',
  });
  const third = await client.updateMemoryEntry(id, second.revision, { content: 'Wednesday' });
  const viewed = await client.memoryEntry(id);
  const [whole, clipped] = viewed.changes;
  assert.equal(whole.previousContent, content);
  assert.equal(whole.previousContentComplete, true);
  assert.equal(clipped.previousContent, 'x'.repeat(1199));
  assert.equal(clipped.previousContentComplete, false);
  const updated = await client.updateMemoryEntry(id, third.revision, {
    content: whole.previousContent,
  });
  assert.equal(updated.content, content);
  assert.equal(updated.type, 'experience');
  assert.equal(updated.applicability, 'workspace');
  assert.equal(updated.changes.at(-1).previousContent, 'Wednesday');
  await assert.rejects(client.updateMemoryEntry(id, third.revision, { content: 'stale' }), {
    code: 'conflict',
  });
  let latest = await client.memoryEntry(id);
  assert.equal(latest.content, content);
  for (let i = 0; i < 5; i++)
    latest = await client.updateMemoryEntry(id, latest.revision, { content: 'Later ' + i });
  assert.equal(latest.changes.length, 5);
  assert.equal(latest.changes[0].previousContent, content);
  assert.equal(latest.changes.at(-1).previousContent, 'Later 3');
});
