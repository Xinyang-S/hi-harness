import assert from 'node:assert/strict';
import { tracingChannel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { createCredentialBroker } from '../dist/index.js';

const context = { scope: { tenantId: 't', accountId: 'a', agentId: 'bot' }, principalId: 'owner' };
const input = { provider: 'mail', connectionId: 'inbox' };

function createBroker(t, authorizationUrl = ({ redirectUri }) => redirectUri) {
  const broker = createCredentialBroker({
    providers: [{ id: input.provider, authorizationUrl }],
    secrets: {},
  });
  t.after(() => broker.close());
  return broker;
}

async function assertPortReleased(port) {
  assert.ok(port > 0);
  const server = createServer().listen(port, '127.0.0.1');
  await once(server, 'listening');
  server.close();
}

test('closing the broker expires pending flows and rejects queued authorizations', async (t) => {
  const broker = createBroker(t);
  const flow = await broker.beginAuthorization(context, input);
  assert.equal(broker.flowStatus(flow.flowId), 'pending');
  const queued = broker.beginAuthorization(context, { ...input, connectionId: 'other' });
  await broker.close();
  assert.equal(broker.flowStatus(flow.flowId), 'expired');
  await assert.rejects(queued, { code: 'unavailable' });
  await assertPortReleased(Number(new URL(flow.authorizationUrl).port));
});

test('closing while the callback server starts releases its port', async (t) => {
  const broker = createBroker(t);
  // Observe the real bind before the broker resumes, without relying on timer ordering.
  const listening = tracingChannel('net.server.listen').asyncEnd;
  let port, closing;
  const shutdown = ({ server }) => {
    listening.unsubscribe(shutdown);
    port = server.address().port;
    closing = broker.close();
  };
  listening.subscribe(shutdown);
  t.after(() => listening.unsubscribe(shutdown));

  await assert.rejects(broker.beginAuthorization(context, input), { code: 'unavailable' });
  await closing;
  await assertPortReleased(port);
});

test('a provider error constructing the authorization URL releases the callback port', async (t) => {
  const error = new Error('Provider configuration unavailable');
  let port;
  const broker = createBroker(t, ({ redirectUri }) => {
    port = Number(new URL(redirectUri).port);
    throw error;
  });

  await assert.rejects(broker.beginAuthorization(context, input), error);
  await assertPortReleased(port);
});
