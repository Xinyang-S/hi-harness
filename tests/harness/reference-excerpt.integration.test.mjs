import assert from 'node:assert/strict';
import { test } from 'node:test';
import { referenceExcerpt, SessionReferencePrepareSchema } from '@hi-harness/contracts';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { createSessionReferenceService } from '../../packages/context/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';
import { testDirectory } from '../support/test-directory.mjs';

const original = 'private introduction\r\n🪴 Check the build.\r\n只核对这一段。\rprivate notes';
const passage = '🪴 Check the build.\n只核对这一段。';
const start = original.replace(/\r\n?/g, '\n').indexOf(passage);
const end = start + passage.length;

test('reference offsets count UTF-16, cap Unicode characters and reject split characters', () => {
  assert.equal(referenceExcerpt('🪴'.repeat(3000), 0, 6000), '🪴'.repeat(3000));
  assert.equal(referenceExcerpt('a'.repeat(3001), 0, 3001), undefined);
  assert.equal(referenceExcerpt('🪴', 0, 1), undefined);
  assert.equal(referenceExcerpt('🪴', 1, 2), undefined);
  assert.equal(referenceExcerpt('  ', 0, 2), undefined);
  assert.equal(referenceExcerpt('a', 0, 2), undefined);
  assert.equal(
    SessionReferencePrepareSchema.safeParse({
      sourceId: 'fixture',
      id: '1',
      selection: { snapshotId: 'a'.repeat(64), start: 3, end: 2 },
    }).success,
    false,
  );
});

async function fixture(t) {
  const context = {
    principalId: 'owner',
    scope: { tenantId: 'test', accountId: 'owner', agentId: 'default' },
  };
  const source = {
    id: 'fixture',
    label: 'Example',
    list: async () => ({ items: [] }),
    read: async (input) => {
      assert.ok(!('selection' in input));
      return { id: 'item', title: 'private title', content: source.content };
    },
    content: original,
  };
  const service = createSessionReferenceService({
    root: await testDirectory('hh-reference-excerpt-'),
    providers: async () => (source.enabled === false ? [] : [source]),
  });
  const gateway = await startGateway(
    { host: '127.0.0.1', port: 0 },
    { authenticate: async () => context, sessionReferences: service },
  );
  t.after(() => gateway.close());
  const api = createGatewayClient({ baseUrl: gateway.url, token: 'local-fixture' });
  const client = createChatClient({
    request: (path, method = 'GET', body) => api.request(method, path, body),
  });
  return { client, context, source, service };
}

test('the selected snapshot, prompt and displayed label contain no original title, link or surrounding text', async (t) => {
  const { client, context, service } = await fixture(t);
  for (const request of [
    { sourceId: 'fixture', id: 'item' },
    { sourceId: 'fixture', url: 'https://example.com/private' },
  ]) {
    const full = await client.prepareReference(request);
    assert.match(full.contextText, /private introduction/);
    const clip = await client.prepareReference({
      ...request,
      selection: { snapshotId: full.id, start, end },
    });
    assert.ok(clip.excerptOnly);
    assert.notEqual(clip.id, full.id);
    assert.equal(clip.sourceUrl, undefined);
    assert.equal(clip.sourceItemId, undefined);
    assert.doesNotMatch(JSON.stringify(clip), /private/);
    assert.ok(!clip.contextText.includes(full.id));
    assert.ok(clip.contextText.includes(JSON.stringify(passage)));
    assert.match(clip.contextText, /"truncated":false/);
    assert.deepEqual(await client.previewReference(clip.id), { content: passage });
    assert.deepEqual(await client.previewReference(full.id), { content: original });
    await assert.rejects(service.preview({ ...context, principalId: 'other' }, clip.id));
  }
});

test('stale selections, missing providers and invalid ranges cannot silently attach a full reference', async (t) => {
  const { client, source } = await fixture(t);
  const request = { sourceId: 'fixture', id: 'item' };
  const full = await client.prepareReference(request);
  const select = (from = start, to = end) =>
    client.prepareReference({
      ...request,
      selection: { snapshotId: full.id, start: from, end: to },
    });
  await assert.rejects(select(start, start + 1));
  await assert.rejects(select(start, end + 900));
  source.content = 'a new message\r\n' + original;
  await assert.rejects(select());
  source.content = original;
  source.enabled = false;
  await assert.rejects(select());
});
