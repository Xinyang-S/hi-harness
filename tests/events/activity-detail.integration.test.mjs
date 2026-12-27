import assert from 'node:assert/strict';
import test from 'node:test';
import { createIngestionClient } from '../../packages/client-sdk/dist/index.js';
import { createApplicationHandler } from '../../packages/gateway/dist/routes.js';
import { activityGoals } from '../../apps/runtime-service/dist/bootstrap/events/event-routing.js';

test('a read-only Activity client can inspect partial handoffs without loading all goals or administering channels', async () => {
  const context = {
    scope: { tenantId: 'local', accountId: 'test', agentId: 'assistant' },
    principalId: 'user',
    requestId: 'r',
    traceId: 't',
  };
  const main = { type: 'main_session', id: 'main' };
  const goal = { type: 'goal_session', id: 'goal-session' };
  const item = {
    eventId: 'event-one',
    received: { event: { client: { app: 'Calendar' }, body: 'Launch' } },
    evaluation: {
      status: 'decided',
      decisions: [
        { target: main, tag: 'do' },
        { target: goal, tag: 'do' },
        { target: { type: 'goal_session', id: 'other-owner' }, tag: 'wait' },
        { target: { type: 'goal_session', id: 'removed' }, tag: 'wait' },
        { target: { type: 'goal_session', id: 'ignored' }, tag: 'trash' },
      ],
    },
    delivery: { status: 'pending', reason: 'receipt_unconfirmed' },
  };
  const detail = {
    ...item,
    handoffs: [
      { target: goal, state: 'accepted' },
      { target: main, state: 'pending' },
    ],
  };
  const lookups = [];
  const storage = {
    goals: {
      async getBySession(scope, id) {
        assert.deepEqual(scope, context.scope);
        lookups.push(id);
        if (id === 'removed') return null;
        return {
          goalId: 'public-id',
          goalSessionId: id,
          ownerPrincipalId: id === goal.id ? 'user' : 'other',
          title: 'Release',
          description: 'private',
        };
      },
    },
  };
  const handle = createApplicationHandler(
    {
      authenticate: async () => context,
      events: {
        async list(ctx, query) {
          assert.deepEqual(ctx.scope, context.scope);
          assert.deepEqual(query, { limit: 50, cursor: 'page+2' });
          return { items: [item] };
        },
        async get(ctx, id) {
          assert.deepEqual(ctx.scope, context.scope);
          return id === item.eventId ? detail : null;
        },
      },
      activityGoals: (ctx, event) => activityGoals(storage, ctx, event),
    },
    () => 'http://localhost',
    { directAccess: true },
  );
  const client = createIngestionClient({
    async request(url, method = 'GET') {
      assert.equal(method, 'GET');
      let status, response;
      await handle(
        { method, url, headers: { host: 'localhost', authorization: 'Bearer test' } },
        {
          writeHead(code) {
            status = code;
          },
          end(body) {
            response = JSON.parse(body);
          },
        },
      );
      if (status !== 200) throw Error('HTTP ' + status);
      return response;
    },
  });
  assert.deepEqual(await client.events({ limit: 50, cursor: 'page+2' }), { items: [item] });
  assert.deepEqual(await client.event(item.eventId), detail);
  assert.deepEqual(lookups, []);
  assert.deepEqual(await client.event(item.eventId, { includeGoals: true }), {
    ...detail,
    goals: [{ goalId: 'public-id', goalSessionId: goal.id, title: 'Release' }],
  });
  assert.deepEqual(lookups, ['goal-session', 'other-owner', 'removed']);
  await assert.rejects(client.event('missing', { includeGoals: true }), /HTTP 404/);
  assert.equal(lookups.length, 3);
});
