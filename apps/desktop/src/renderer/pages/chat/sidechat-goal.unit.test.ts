import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatMessage, ChatSnapshot, ConversationRunSummary } from '@hi-harness/contracts';
import { chatTimeline, sidechatDisplayMessages } from './chat-timeline.js';
import {
  completedSidechatReply,
  sidechatGoalSource,
  selectedPassages,
  goalDescriptionLimit,
} from './sidechat-goal.js';

const reply: ChatMessage = {
  role: 'assistant',
  id: 'answer',
  runId: 'last',
  text: 'Check the API.\n\nPrivate context\n\nConfirm the rollout.',
  createdAt: '2026-01-01T12:00:00.000Z',
};
const run: ConversationRunSummary = {
  runId: 'last',
  sessionId: 'side',
  trigger: { kind: 'human', messageId: 'request' },
  status: 'succeeded',
  startedAt: reply.createdAt,
  toolCalls: 0,
  failedToolCalls: 0,
};
const chat = {
  conversationId: 'side',
  purpose: 'history',
  status: 'succeeded',
  runId: 'last',
  runs: [run],
} as const;

test('only a settled side chat ending with a visible assistant reply offers a draft', () => {
  const current = { ...chat, runs: [run] };
  assert.equal(completedSidechatReply(current, reply), reply);
  assert.equal(
    completedSidechatReply({ purpose: 'history', status: 'idle', conversationId: 'side' }, reply),
    reply,
  );
  assert.equal(completedSidechatReply(current), undefined);
  for (const status of [
    'queued',
    'starting',
    'running',
    'awaiting_approval',
    'failed',
    'cancelled',
    'unknown_outcome',
  ] as const satisfies readonly ChatSnapshot['status'][])
    assert.equal(completedSidechatReply({ ...current, status }, reply), undefined);
  for (const purpose of ['main', 'goal'] as const)
    assert.equal(completedSidechatReply({ ...current, purpose }, reply), undefined);
  assert.equal(completedSidechatReply({ ...current, writerBlocked: true }, reply), undefined);
  assert.equal(
    completedSidechatReply({ ...current, runs: [{ ...run, status: 'failed' }] }, reply),
    undefined,
  );
  assert.equal(
    completedSidechatReply(
      {
        ...current,
        runs: [{ ...run, trigger: { kind: 'event', sourceId: 'issue', summary: 'event' } }],
      },
      reply,
    ),
    undefined,
  );
  const forbidden: Partial<ChatMessage>[] = [
    { role: 'user' },
    { text: '  ' },
    { runId: 'stale' },
    { origin: 'tool' },
    { origin: 'session' },
    { userInputRequest: { runId: 'last', requestId: 'input' } },
    { forkedFromConversationId: 'parent' },
    { source: { kind: 'goal', conversationId: 'side', runId: 'last' } },
    { source: { kind: 'speak', conversationId: 'other', runId: 'last' } },
  ];
  for (const patch of forbidden)
    assert.equal(completedSidechatReply(current, { ...reply, ...patch }), undefined);
});

test('the picker sees only rendered text after side chat cleanup and timeline filtering', () => {
  const messages = sidechatDisplayMessages([
    {
      ...reply,
      text: '<in-app-browser-context>private url</in-app-browser-context>\nPlan the release.',
    },
    {
      ...reply,
      id: 'hidden',
      source: { kind: 'session', conversationId: 'other', runId: 'foreign' },
      text: 'Private session',
    },
  ]);
  const { rows } = chatTimeline(messages, [run], 'history');
  const candidate = completedSidechatReply({ ...chat, runs: [run] }, rows.at(-1)?.message);
  assert.ok(candidate);
  assert.deepEqual(sidechatGoalSource('Title', candidate).passages, ['Plan the release.']);
});

test('source selection is opt-in, stable in reply order and cannot carry hidden fields', () => {
  const source = sidechatGoalSource('Project', {
    ...reply,
    inlineFileImages: [{ url: 'file:///private', index: 1 }],
  });
  assert.deepEqual(source, {
    title: 'Project',
    passages: ['Check the API.', 'Private context', 'Confirm the rollout.'],
    partial: false,
  });
  assert.equal(selectedPassages(source, new Set()), '');
  assert.equal(
    selectedPassages(source, new Set([2, 0, 2, 77])),
    'Check the API.\n\nConfirm the rollout.',
  );
  assert.equal(selectedPassages(source, new Set([1])), 'Private context');
});

test('long paragraphs can be selected in parts and over-limit choices are never silently clipped', () => {
  const text = 'x'.repeat(719) + '🎯' + '界'.repeat(1800);
  const source = sidechatGoalSource('Long', { ...reply, text });
  assert.equal(source.partial, false);
  assert.equal(source.passages.join(''), text);
  assert.ok(
    source.passages.every((x) => x.length <= 720 && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(x)),
  );
  assert.ok(selectedPassages(source, new Set([0, 1, 2])).length > goalDescriptionLimit);
  const many = sidechatGoalSource('Many', {
    ...reply,
    text: Array(17).fill('alpha').join('\r\n\r\n'),
  });
  assert.equal(many.passages.length, 16);
  assert.ok(many.partial);
  assert.ok(!sidechatGoalSource('All', { ...reply, text: many.passages.join('\r\n\r\n') }).partial);
});
