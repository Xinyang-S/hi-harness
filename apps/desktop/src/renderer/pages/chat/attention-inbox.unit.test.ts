import assert from 'node:assert/strict';
import test from 'node:test';
import type { AttentionItem } from '@hi-harness/contracts';
import { inboxRows, resolveInboxDestination, type InboxClient } from './attention-inbox.js';

const result: AttentionItem = {
  key: 'base',
  kind: 'result',
  conversationId: 'main',
  messageId: 'msg',
  sourceLabel: 'Main',
  title: 'Reply',
  summary: 'Travel plans',
  createdAt: '2026-11-23T10:00:00Z',
  requiresAction: false,
  systemNotification: false,
};
const failure: AttentionItem = {
  ...result,
  key: 'failed',
  kind: 'failed',
  requiresAction: true,
  runId: 'run',
};
const approval: AttentionItem = {
  ...failure,
  key: 'approval',
  kind: 'approval',
  approvalId: 'request',
  conversationPurpose: 'history',
  conversationId: 'side',
  presentation: { variant: 'approval', source: 'side', conversationTitle: 'Review clinic' },
};
const update: AttentionItem = {
  ...result,
  key: 'update',
  createdAt: '2026-11-23T12:00:00Z',
  presentation: { source: 'goal', variant: 'goal-update', conversationTitle: 'Reports' },
};

test('approvals and failures lead the view, followed by newest unread results without changing the feed', () => {
  const input = [result, update, failure, approval];
  assert.deepEqual(
    inboxRows(input, 'all', '').map((r) => r.item.key),
    ['approval', 'failed', 'update', 'base'],
  );
  assert.deepEqual(
    input.map((i) => i.key),
    ['base', 'update', 'failed', 'approval'],
  );
  assert.deepEqual(
    inboxRows(input, 'approval', '  CLINIC ').map((r) => r.item.approvalId),
    ['request'],
  );
  assert.equal(inboxRows(input, 'failed', 'Travel').length, 0);
  assert.deepEqual(
    inboxRows(input, 'unseen', 'reports').map((r) => r.item.key),
    ['update'],
  );
  assert.deepEqual(
    inboxRows(input, 'all', 'PLANS').map((r) => r.item.key),
    ['update', 'base'],
  );
});

test('missing receipt identity, seen replies and action items never inflate unread results', () => {
  const { messageId: _, ...legacy } = result;
  const items = [
    legacy,
    { ...result, seen: true as const },
    { ...result, requiresAction: true },
    approval,
    failure,
  ];
  assert.deepEqual(inboxRows(items, 'unseen', ''), []);
  assert.equal(inboxRows(items, 'recent', '').length, 3);
});

test('delivery routing wins over the Goal label and only the selected target is loaded', async () => {
  const calls: string[] = [];
  const client = {
    async goal(goalId: string) {
      calls.push(goalId);
      return { goalId, title: 'Goal' };
    },
    async get(conversationId: string) {
      calls.push(conversationId);
      return { conversationId, purpose: 'history' };
    },
  } as unknown as InboxClient;
  assert.equal((await resolveInboxDestination(client, update)).kind, 'main');
  assert.deepEqual(calls, []);
  assert.equal((await resolveInboxDestination(client, approval)).kind, 'history');
  assert.equal((await resolveInboxDestination(client, { ...failure, goalId: 'g' })).kind, 'goal');
  assert.deepEqual(calls, ['side', 'g']);
});

test('missing or mismatched targets do not fall through to a different conversation', async () => {
  const client = {
    async goal() {
      return { goalId: 'another' };
    },
    async get() {
      return { conversationId: 'side', purpose: 'main' };
    },
  } as unknown as InboxClient;
  await assert.rejects(resolveInboxDestination(client, approval), /missing_side_chat/);
  await assert.rejects(
    resolveInboxDestination(client, { ...failure, goalId: 'g' }),
    /missing_goal/,
  );
});
