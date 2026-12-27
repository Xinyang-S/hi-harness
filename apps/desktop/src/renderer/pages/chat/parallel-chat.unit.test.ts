import assert from 'node:assert/strict';
import test from 'node:test';
import {
  newBranches,
  sendBranch,
  branchResult,
  type PanelClient,
  type Branch,
} from './parallel-chat.js';
import type { ChatSnapshot } from '@hi-harness/contracts';

const sources = [
  { kind: 'pi', profileId: 'red' },
  { kind: 'codex', profileId: 'blue' },
] as const;
const snapshot = (change: Partial<ChatSnapshot> = {}): ChatSnapshot => ({
  purpose: 'history',
  kind: 'pi',
  profileId: 'red',
  conversationId: 'one',
  nativeSessionId: '',
  messages: [],
  status: 'idle',
  canSend: true,
  events: [],
  permission: 'ask',
  ...change,
});
const current = () => true;

test('two or three distinct profiles get separate draft and message identities', () => {
  const group = newBranches(sources);
  assert.equal(new Set(group.flatMap((b) => [b.clientConversationId, b.clientMessageId])).size, 4);
  assert.throws(() => newBranches([sources[0]]));
  assert.throws(() => newBranches([...sources, sources[1]]));
  assert.throws(() => newBranches([...sources, ...sources]));
});

test('a lost reply can be recovered from the existing input without submitting again', async () => {
  const initial = newBranches(sources)[0]!;
  const calls: string[] = [];
  const client = {
    async createHistoryDraft(profile: string, key: string, options: unknown) {
      assert.equal(profile, 'red');
      assert.equal(key, initial.clientConversationId);
      assert.deepEqual(options, { permission: 'ask' });
      return calls.length
        ? snapshot({
            messages: [
              {
                role: 'user',
                id: 'saved',
                text: 'Hi',
                clientMessageId: initial.clientMessageId,
                createdAt: '',
              },
            ],
          })
        : snapshot();
    },
    async send(_id: string, text: string, key: string) {
      assert.equal(text, 'Hi');
      calls.push(key);
      throw Error('lost');
    },
  } as unknown as PanelClient;
  const lost = await sendBranch(client, initial, 'Hi', current);
  assert.equal(lost.phase, 'unconfirmed');
  const saved = await sendBranch(client, lost, 'Hi', current);
  assert.equal(saved.phase, 'accepted');
  assert.equal(saved.messageId, 'saved');
  assert.equal(await sendBranch(client, saved, 'Hi', current), saved);
  assert.deepEqual(calls, [initial.clientMessageId]);
});

test('no send after a profile, permission, scope or draft changes', async () => {
  const first = newBranches(sources)[0]!;
  let sends = 0;
  for (const [draft, stillActive] of [
    [snapshot({ permission: 'full' }), true],
    [snapshot({ profileId: 'blue' }), true],
    [snapshot({ hasEarlier: true }), true],
    [snapshot(), false],
  ] as const) {
    const client = {
      createHistoryDraft: async () => draft,
      send: async () => {
        sends++;
      },
    } as unknown as PanelClient;
    assert.equal((await sendBranch(client, first, 'Hi', () => stillActive)).phase, 'changed');
  }
  assert.equal(sends, 0);
});

test('the comparison binds answers to the submitted input and its run across later follow-ups', () => {
  const branch: Branch = {
    ...newBranches(sources)[0]!,
    phase: 'accepted',
    conversationId: 'one',
    messageId: 'q',
  };
  const view = snapshot({
    status: 'succeeded',
    messages: [
      { id: 'q', role: 'user', text: 'Question', runId: 'r', createdAt: '' },
      { id: 'a', role: 'assistant', text: 'Answer', runId: 'r', createdAt: '' },
      {
        id: 't',
        role: 'assistant',
        text: 'Tool question',
        userInputRequest: { runId: 'r', requestId: 't' },
        runId: 'r',
        createdAt: '',
      },
      { id: 'b', role: 'assistant', text: 'Different reply', runId: 'later', createdAt: '' },
    ],
  });
  assert.deepEqual(branchResult(branch, view), { status: 'answered', preview: 'Answer' });
  assert.equal(branchResult(branch, { ...view, conversationId: 'other' }).status, 'inspect');
  assert.equal(
    branchResult(branch, { ...view, messages: view.messages.slice(1) }).status,
    'inspect',
  );
  assert.equal(branchResult(branch, snapshot({ status: 'awaiting_approval' })).status, 'action');
  assert.equal(
    branchResult(branch, snapshot({ turnMessageId: 'later', status: 'running' })).status,
    'inspect',
  );
});
