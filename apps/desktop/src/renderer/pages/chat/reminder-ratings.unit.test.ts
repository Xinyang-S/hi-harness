import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage, ConversationRunSummary, OutputRating } from '@hi-harness/contracts';
import { ratingForMessage, reminderTargets, sameRatingTarget } from './reminder-ratings.js';

const conversationId = 'main';
const createdAt = '2026-01-01T03:00:00Z';
const message = (id: string, runId: string): ChatMessage => ({
  id,
  createdAt,
  role: 'assistant',
  text: 'Sensitive message',
  source: { kind: 'speak', runId, conversationId },
});
const human: ConversationRunSummary = {
  runId: 'human',
  sessionId: 'local',
  trigger: { kind: 'human', messageId: 'prompt' },
  status: 'succeeded',
  startedAt: createdAt,
  toolCalls: 0,
  failedToolCalls: 0,
};

test('only recent same-chat assistant speech is considered and content never leaves the renderer', () => {
  const messages: ChatMessage[] = [
    message('keep', 'automatic'),
    message('user-request', 'human'),
    { ...message('user', 'run'), role: 'user' },
    { ...message('goal', 'run'), source: { kind: 'goal', conversationId, runId: 'run' } },
    {
      ...message('other', 'run'),
      source: { kind: 'speak', conversationId: 'elsewhere', runId: 'run' },
    },
    { role: 'assistant', text: 'no source', id: 'legacy', createdAt },
  ];
  assert.deepEqual(reminderTargets({ conversationId, messages, runs: [human] }), [
    { messageId: 'keep', runId: 'automatic' },
  ]);
});

test('one request covers the latest twenty candidates even with older history loaded', () => {
  const messages = Array.from({ length: 60 }, (_, i) => message('m' + i, 'r' + i));
  const targets = reminderTargets({ conversationId, messages });
  assert.equal(targets.length, 20);
  assert.equal(targets[0]?.messageId, 'm59');
  assert.equal(targets.at(-1)?.messageId, 'm40');
});

test('a rating applies to exactly one output and one message in the right run and chat', () => {
  const row: OutputRating = {
    messageId: 'write',
    runId: 'run',
    conversationId,
    requestId: 'a'.repeat(64),
    revision: 1,
    value: 'helpful',
  };
  const original = message('write', 'run');
  assert.deepEqual(ratingForMessage([row], conversationId, original), row);
  assert.equal(ratingForMessage([row], conversationId, message('different', 'run')), undefined);
  assert.equal(ratingForMessage([row], conversationId, message('write', 'other')), undefined);
  assert.equal(ratingForMessage([row], 'other', original), undefined);
  for (const patch of [
    { conversationId: 'other' },
    { runId: 'other' },
    { messageId: 'other' },
    { requestId: 'b'.repeat(64) },
  ])
    assert.equal(sameRatingTarget(row, { ...row, ...patch }), false);
  assert.ok(sameRatingTarget(row, { ...row, revision: 2, value: null }));
});
