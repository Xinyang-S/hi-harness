import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatMessage, ConversationArtifact } from '@hi-harness/contracts';
import { artifactsByMessage } from './artifact-cards.js';
import { chatOutputs, matchingOutputs, outputPreview } from './chat-outputs.js';

const first: ConversationArtifact = {
  id: 'report-one',
  runId: 'turn',
  title: 'Delivery',
  type: 'document',
  subtype: 'md',
  summary: 'Monday',
  path: '/private/draft.md',
  createdAt: '2026-11-02T01:00:00Z',
};
const second: ConversationArtifact = {
  ...first,
  id: 'report-two',
  runId: 'other',
  summary: 'Tuesday',
  subtype: 'pdf',
  createdAt: '2026-11-03T01:00:00Z',
};
const question: ChatMessage = {
  id: 'ask',
  role: 'user',
  text: 'Prepare it',
  createdAt: first.createdAt,
  runId: 'turn',
};
const answer: ChatMessage = {
  id: 'answer',
  role: 'assistant',
  text: 'Attached',
  createdAt: first.createdAt,
  source: { kind: 'speak', runId: 'turn', conversationId: 'here' },
};

function rows(messages: ChatMessage[], items = [first, second]) {
  return chatOutputs('here', items, messages, artifactsByMessage(messages, items));
}

test('same names stay separate and only the rendered card is a jump target', () => {
  const entries = rows([question, answer, { ...answer, id: 'last' }]);
  assert.deepEqual(
    entries.map((e) => [e.number, e.item.id, e.messageId]),
    [
      [1, 'report-one', 'last'],
      [2, 'report-two', undefined],
    ],
  );
  assert.equal(rows([question])[0]?.messageId, question.id);
  assert.equal(rows([])[0]?.messageId, undefined);
  assert.equal(matchingOutputs(entries, '', '', false, true).length, 1);
  assert.equal(matchingOutputs(entries, '', 'PDF', false, true).length, 0);
});

test('foreign, event and relayed messages do not supply a jump', () => {
  for (const source of [
    { ...answer.source!, runId: 'unrelated' },
    { ...answer.source!, conversationId: 'other' },
    { ...answer.source!, kind: 'event' as const },
    { ...answer.source!, kind: 'goal' as const },
    { ...answer.source!, kind: 'session' as const },
  ])
    assert.equal(rows([{ ...answer, source, runId: 'turn' }])[0]?.messageId, undefined);
  assert.equal(rows([{ ...question, origin: 'event' }])[0]?.messageId, undefined);
});

test('literal search matches visible metadata and never targets a file or URL', () => {
  const entries = rows(
    [],
    [first, { ...second, summary: 'TUESDAY [3]', url: 'https://local.invalid/hidden' }],
  );
  assert.equal(matchingOutputs(entries, '  deliVERY  ', '', false).length, 2);
  assert.equal(matchingOutputs(entries, 'day [3]', 'PDF', false)[0]?.item.id, second.id);
  for (const token of ['private', 'draft.md', 'hidden', '.*', 'report-one']) {
    assert.equal(matchingOutputs(entries, token, '', false).length, 0);
  }
});

test('oldest and newest orders are stable with equal and invalid times', () => {
  const entries = rows(
    [],
    [first, second, { ...first, id: 'equal' }, { ...second, id: 'unknown', createdAt: '?' }],
  );
  const order = (oldest: boolean) =>
    matchingOutputs(entries, '', '', oldest).map((entry) => entry.item.id);
  assert.deepEqual(order(false), ['report-two', 'equal', 'report-one', 'unknown']);
  assert.deepEqual(order(true), ['report-one', 'equal', 'report-two', 'unknown']);
  assert.deepEqual(
    entries.map((entry) => entry.number),
    [1, 2, 3, 4],
  );
});

test('ambiguous and empty identifiers never expose duplicate preview actions', () => {
  const result = rows([], [first, second, { ...first, title: 'Copy' }, { ...second, id: '' }]);
  assert.deepEqual(
    result.map((e) => e.item.id),
    [second.id],
  );
});

test('preview uses an artifact ID without adopting file paths or embedded URL fields', () => {
  const input = {
    ...first,
    webUrl: 'https://local.invalid/',
    url: 'https://local.invalid/',
    appCode: 'private',
    messageId: 'foreign',
    offset: 1,
  };
  assert.deepEqual(outputPreview(input), {
    id: 'report-one',
    runId: 'turn',
    title: 'Delivery',
    type: 'document',
    subtype: 'md',
    summary: 'Monday',
    createdAt: first.createdAt,
  });
});
