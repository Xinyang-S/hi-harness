import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { writePrivateTextFile } from '@hi-harness/fs';
import { channelPlugin } from '../dist/index.js';

async function partialResponse(t, lookup) {
  const root = await mkdtemp(join(tmpdir(), 'hh-composio-start-'));
  const context = { principalId: 'u', scope: { tenantId: 't', accountId: 'a', agentId: 'pa' } };
  const owner = createHash('sha256')
    .update(JSON.stringify(['t', 'a', 'u']))
    .digest('hex');
  const directory = join(root, 'channels', 'composio', owner);
  await writePrivateTextFile(
    join(directory, 'project.json'),
    JSON.stringify({ id: 'p', org: 'o', userKey: 'fixture' }),
  );
  await writePrivateTextFile(
    join(directory, 'accounts', 'test.json'),
    JSON.stringify({ project: 'p', account: 'ca_test' }),
  );
  const closed = Promise.withResolvers();
  const headers = Promise.withResolvers();
  const server = createServer((_request, response) => {
    response.on('close', closed.resolve);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.write('{"status":');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const send = globalThis.fetch;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/@composio/core/latest') return Response.json({ version: '0.31.0' });
    assert.equal(url.origin, 'https://backend.composio.dev');
    const path = url.pathname;
    const kind = {
      '/api/v3.1/connected_accounts/ca_test': 'account',
      '/api/v3.1/tools/execute/proxy': 'profile',
      '/api/v3.1/trigger_instances/active': 'subscriptions',
    }[path];
    assert.ok(kind, path);
    requests.push(kind);
    if (kind === lookup && requests.filter((item) => item === kind).length === 1) {
      const response = await send('http://127.0.0.1:' + server.address().port, options);
      headers.resolve();
      return response;
    }
    if (kind === 'subscriptions') return Response.json({ items: [], total_pages: 0 });
    if (kind === 'profile') return Response.json({ status: 200, data: { login: 'example' } });
    return Response.json({
      id: 'ca_test',
      status: 'ACTIVE',
      status_reason: null,
      toolkit: { slug: 'github' },
      auth_config: { id: 'ac', is_composio_managed: true, is_disabled: false },
      is_disabled: false,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    });
  });
  const deployment = await channelPlugin.configure({}, { dataDirectory: root });
  const host = new AbortController();
  const plugin = deployment.bind(context, 'github', 'test').plugin;
  const create = () => plugin.create({ signal: host.signal });
  const adapter = await create();
  t.after(async () => {
    host.abort();
    server.close();
    server.closeAllConnections();
    await adapter.stop();
    await deployment.close();
    await rm(root, { recursive: true, force: true });
  });
  const started = adapter.start();
  await Promise.race([headers.promise, started.then(() => assert.fail('Expected pending lookup'))]);
  await setImmediate();
  return { adapter, host, started, closed: closed.promise, requests, create };
}

for (const action of ['host abort', 'adapter stop']) {
  test(
    action + ' interrupts a partial account response before subscription discovery',
    { timeout: 5000 },
    async (t) => {
      const { adapter, host, started, closed, requests } = await partialResponse(t, 'account');
      const rejected = assert.rejects(started);
      if (action === 'host abort') host.abort();
      else await adapter.stop();
      await Promise.all([rejected, closed]);
      assert.deepEqual(requests, ['account']);
    },
  );
}

for (const [lookup, duration] of [
  ['account', 30000],
  ['profile', 5000],
]) {
  test('a stalled ' + lookup + ' lookup closes at its deadline', { timeout: 5000 }, async (t) => {
    const deadline = new AbortController();
    const timeout = AbortSignal.timeout;
    t.mock.method(AbortSignal, 'timeout', (ms) =>
      ms === duration && !deadline.signal.aborted ? deadline.signal : timeout(ms),
    );
    const { adapter, started, closed, create, requests } = await partialResponse(t, lookup);
    deadline.abort();
    if (lookup === 'profile') {
      await Promise.all([started, closed]);
      assert.equal(adapter.account(), 'GitHub account');
      assert.ok(requests.includes('subscriptions'));
    } else {
      await Promise.all([assert.rejects(started), closed]);
      assert.deepEqual(requests, ['account']);
      await adapter.stop();
      const retry = await create();
      t.after(() => retry.stop());
      await retry.start();
      assert.equal(retry.account(), '@example');
    }
  });
}
