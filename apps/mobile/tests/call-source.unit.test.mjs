import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatClient } from '@hi-harness/client-sdk';
import { derivePendingApprovals } from '../dist/features/chat/chat-projection.js';
import {
  cancelReminder,
  reminder,
  resolveCallSource,
} from '../dist/features/notifications/call-source.js';

const callId = 'vc_' + 'a'.repeat(32);
const approval = {
  callId,
  state: 'scheduled',
  category: 'approval_pending',
  triggerSource: 'policy',
  scheduledFor: '2026-11-20T16:00:00.000Z',
  conversationId: 'chat-3',
  runId: 'r1',
  approvalId: 'a2',
};
const taskCall = { ...approval, category: 'task_attention', itemRef: { type: 'task', id: 't3' } };
const source = (client, call) => resolveCallSource(client, call, derivePendingApprovals);

test('reminder display data omits destination, provider and raw failure details', () => {
  const privateFields = {
    maskedPhoneNumber: 'private',
    providerCallId: 'private',
    errorMessage: 'private',
    providerId: 'private',
    reason: 'private',
    idempotencyKey: 'private',
  };
  assert.deepEqual(reminder({ ...approval, ...privateFields }), approval);
  for (const patch of [{ state: 'constructor' }, { callId: '../bad' }, { category: 'unknown' }])
    assert.equal(reminder({ ...approval, ...patch }), undefined);
});

test('the delivery status never substitutes for a current task or goal lookup', async () => {
  const log = [];
  const client = createChatClient({
    request: async (path, method) => {
      log.push([path, method]);
      if (path === '/v1/tasks/t3')
        return { taskId: 't3', state: 'awaiting_confirmation', title: 'Check delivery' };
      if (path === '/v1/goals/g1') return { goalId: 'g1', state: 'paused', title: 'Publish' };
      throw Error('unexpected request');
    },
  });
  assert.deepEqual(await source(client, { ...taskCall, state: 'answered' }), {
    kind: 'task',
    id: 't3',
    title: 'Check delivery',
    status: 'calls.needsDecision',
  });
  assert.deepEqual(await source(client, { ...taskCall, itemRef: { type: 'goal', id: 'g1' } }), {
    kind: 'goal',
    id: 'g1',
    title: 'Publish',
    status: 'work.paused',
  });
  assert.deepEqual(log, [
    ['/v1/tasks/t3', 'GET'],
    ['/v1/goals/g1', 'GET'],
  ]);
});

test('check the exact conversation, run and approval, including an already resolved request', async () => {
  const ask = { type: 'approval_required', approvalRef: 'ref', request: { id: 'a2' } };
  const chat = {
    conversationId: 'chat-3',
    runId: 'r1',
    status: 'awaiting_approval',
    title: 'Release',
    events: [{ runId: 'r1', event: ask }],
  };
  const client = {
    get: async (id, limit) => {
      assert.equal(id, 'chat-3');
      assert.equal(limit, 1);
      return chat;
    },
  };
  assert.deepEqual(await source(client, approval), {
    kind: 'chat',
    id: 'chat-3',
    title: 'Release',
    status: 'calls.pending',
  });
  for (const change of [{ runId: 'r2' }, { approvalId: 'a3' }, { approvalId: undefined }]) {
    assert.equal((await source(client, { ...approval, ...change })).status, 'calls.unverified');
  }
  chat.events.push({ runId: 'r1', event: { type: 'approval_resolved', approvalRef: 'ref' } });
  assert.equal((await source(client, approval)).status, 'calls.notPending');
  chat.conversationId = 'chat-2';
  assert.equal(await source(client, approval), undefined);
});

test('unverified IDs, tests, events and inaccessible sources never route to another chat', async () => {
  for (const call of [
    { ...taskCall, itemRef: { type: 'task', id: '..' } },
    { ...taskCall, itemRef: { type: 'event', id: 'event-5' } },
    { ...approval, triggerSource: 'test' },
    { ...approval, conversationId: '../main' },
  ])
    assert.equal(await source({}, call), undefined);
  assert.equal(await source({ task: async () => ({ taskId: 'other' }) }, taskCall), undefined);
  await assert.rejects(
    source(
      {
        task: async () => {
          throw Error('unavailable');
        },
      },
      taskCall,
    ),
  );
});

test('the service decides cancellation and an uncertain write is never retried', async () => {
  const requests = [];
  const client = createChatClient({
    request: async (...args) => {
      requests.push(args);
      if (requests.length === 1) return { ...approval, state: 'dialing' };
      if (requests.length === 2) return { ...approval, state: 'cancelled' };
      if (requests.length === 3)
        return { ...approval, state: 'cancelled', callId: 'vc_' + 'b'.repeat(32) };
      throw Error('offline');
    },
  });
  assert.equal(await cancelReminder(client, { ...approval, state: 'placed' }), undefined);
  assert.equal(await cancelReminder(client, { ...approval, callId: '../settings' }), undefined);
  assert.equal((await cancelReminder(client, approval)).state, 'dialing');
  assert.equal((await cancelReminder(client, approval)).state, 'cancelled');
  assert.equal(await cancelReminder(client, approval), undefined);
  await assert.rejects(cancelReminder(client, approval), /offline/);
  assert.equal(requests.length, 4);
  for (const req of requests)
    assert.deepEqual(req.slice(0, 3), [
      '/v1/notifications/voice-call/records/' + callId + '/cancel',
      'POST',
      {},
    ]);
});

test('Expo query serialization keeps active filters and pagination without URLSearchParams.size', async (t) => {
  const Original = URLSearchParams;
  class ExpoParams extends Original {
    get size() {
      return undefined;
    }
  }
  globalThis.URLSearchParams = ExpoParams;
  t.after(() => {
    globalThis.URLSearchParams = Original;
  });
  const urls = [];
  const client = createChatClient({
    request: async (path) => {
      urls.push(path);
      return { items: [] };
    },
  });
  await client.voiceCallRecords({ state: 'active', limit: 10, cursor: '20' });
  assert.deepEqual(urls, ['/v1/notifications/voice-call/records?state=active&limit=10&cursor=20']);
});
