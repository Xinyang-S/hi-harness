import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createIngestionClient } from '../../packages/client-sdk/dist/index.js';
import { createRuntimeConversationService } from '../../packages/conversations/dist/index.js';
import { createEventService } from '../../packages/events/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';

const context = {
  scope: { tenantId: 'local', accountId: 'one', agentId: 'atlas' },
  principalId: 'user',
  requestId: 'activity',
  traceId: 'activity',
};
const token = 'synthetic-activity-search-token';
async function fixture(t) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'hh-activity-'));
  const storage = await openSqliteStorage({ dataRoot });
  const events = createEventService({ storage });
  const { conversations } = createRuntimeConversationService({
    storage,
    runtimes: { list: () => [], historySources: () => [] },
  });
  const gateway = await startGateway(
    { host: '127.0.0.1', port: 0 },
    {
      conversations,
      services: { events },
      async authenticate(key) {
        if (key !== token) throw Error('unauthenticated');
        return context;
      },
      status: { protocolVersion: 1, persistence: 'sqlite', execution: 'external' },
    },
  );
  t.after(async () => {
    await gateway.close();
    await storage.close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  return { events, client: createIngestionClient({ url: gateway.url, token }), url: gateway.url };
}

function event(id, timestamp, text, app = 'mail') {
  return {
    request_id: id,
    timestamp,
    client: { os: 'service', app, detail: { connection_id: 'work', plugin_id: 'inbox' } },
    body: { messages: [{ text }] },
    context: { text: 'context only' },
  };
}

test('Activity searches stored bodies beyond the live page and preserves source, time and session scope across cursors', async (t) => {
  const { events, client } = await fixture(t);
  const day = '2026-11-07T00:00:00+08:00';
  const earlier = event('earlier', day, 'Release 100%_ready 交付');
  const sameTime = event('same-time', day, 'RELEASE 100%_ready 交付');
  await events.ingestBatch(context, [
    ...Array.from({ length: 51 }, (_, index) =>
      event('news-' + index, '2026-12-01T12:00:00Z', 'Today'),
    ),
    earlier,
    sameTime,
    event('other-app', day, 'Release 100%_ready 交付', 'chat'),
    event('too-old', '2026-11-06T15:59:59.999Z', 'Release 100%_ready 交付'),
    event('wildcards', day, 'Release 100XYready 交付'),
  ]);
  for (const scope of [{ accountId: 'two' }, { agentId: 'comet' }])
    await events.ingest(
      { ...context, scope: { ...context.scope, ...scope } },
      {
        ...earlier,
        request_id: 'outside',
      },
    );

  const live = await client.events({ limit: 50 });
  assert.equal(live.items.length, 50);
  assert.ok(live.items.every((record) => record.received.event.request_id.startsWith('news-')));
  const filters = {
    query: 'release 100%_ready 交付',
    source: { app: 'mail', connectionId: 'work', pluginId: 'inbox' },
    from: day,
    to: '2026-11-06T16:00:00.000Z',
    limit: 1,
  };
  const page = await client.searchEvents(filters);
  assert.equal(page.items.length, 1);
  assert.ok(page.nextCursor);
  const next = await client.searchEvents({ ...filters, cursor: page.nextCursor });
  assert.equal(next.nextCursor, undefined);
  assert.deepEqual(
    [...page.items, ...next.items].map((record) => record.received.event.request_id).sort(),
    ['earlier', 'same-time'],
  );
  assert.deepEqual((await client.searchEvents({ query: 'context only' })).items, []);
  assert.deepEqual((await client.searchEvents({ source: { connectionId: 'home' } })).items, []);
  assert.deepEqual(await client.events({ limit: 50 }), live);
});

test('Activity search rejects untrusted scope, invalid filters and invalid cursors', async (t) => {
  const { client, url, events } = await fixture(t);
  await events.ingest(context, event('saved', '2026-11-01T00:00:00Z', 'release'));
  for (const filter of [
    { accountId: 'two' },
    { source: { agentId: 'comet' } },
    { query: 'a'.repeat(1001) },
    { limit: 101 },
    { from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' },
    { cursor: 'invalid' },
  ])
    await assert.rejects(client.searchEvents(filter), /gateway_http_400/);
  const other = createIngestionClient({ url, token: 'unknown' });
  await assert.rejects(other.searchEvents({ query: 'release' }), /gateway_http_401/);
});
