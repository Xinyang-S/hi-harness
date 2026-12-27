import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createChatClient } from '@hi-harness/client-sdk';
import {
  draftMatches,
  draftPageSize,
  draftTarget,
  listDrafts,
  readDraft,
  resolveDraftTarget,
} from '../dist/features/chat/draft-inbox.js';

const scope = 'r::a::agent';
function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(
    'CREATE TABLE scoped_drafts(scope_key TEXT NOT NULL,conversation_id TEXT NOT NULL,draft_text TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(scope_key,conversation_id))',
  );
  const db = {
    getAllSync: (q, args) => sql.prepare(q).all(...args),
    getFirstSync: (q, args) => sql.prepare(q).get(...args) ?? null,
  };
  const put = (key, text, at = '2026-12-12T10:00:00.000Z', s = scope) =>
    sql.prepare('INSERT OR REPLACE INTO scoped_drafts VALUES(?,?,?,?)').run(s, key, text, at);
  return { db, put };
}
test('reads only saved text for this runtime, account and assistant', (t) => {
  const { db, put } = fixture(t);
  put('main', 'Local');
  put('goal:g', '智能助手');
  put('side', '');
  for (const other of ['other::a::agent', 'r::other::agent', 'r::a::other', 'r::a::agent2']) {
    put('main', 'Other', undefined, other);
    put('hidden', 'Other', undefined, other);
  }
  assert.deepEqual(
    listDrafts(db, scope, '').items.map((row) => row.key),
    ['goal:g', 'main'],
  );
  assert.equal(readDraft(db, scope, 'main').text, 'Local');
  assert.equal(readDraft(db, scope, 'hidden'), null);
  assert.equal(readDraft(db, scope, 'side'), null);
  assert.deepEqual(
    listDrafts(db, scope, '智能').items.map((row) => row.key),
    ['goal:g'],
  );
  assert.deepEqual(listDrafts(db, scope, 'other').items, []);
});

test('orders ties by key and avoids repeats when a fresh draft arrives between pages', (t) => {
  const { db, put } = fixture(t);
  const keys = Array.from(
    { length: draftPageSize + 2 },
    (_, i) => 'c-' + String(i).padStart(3, '0'),
  );
  for (const key of keys.slice().reverse()) put(key, 'saved');
  const page = listDrafts(db, scope, '');
  assert.equal(page.items.length, draftPageSize);
  put('new', 'Newest', '2026-12-14T00:00:00.000Z');
  const next = listDrafts(db, scope, '', page.next);
  assert.deepEqual(
    [...page.items, ...next.items].map((row) => row.key),
    keys,
  );
  assert.equal(next.next, undefined);
  assert.equal(listDrafts(db, scope, '').items[0].key, 'new');
});

test('searches literally beyond the bounded excerpt and reads the full draft only on demand', (t) => {
  const { db, put } = fixture(t);
  const text = '🌱'.repeat(1800) + '\nFind %_ in this DRAFT\n\n';
  put('main', text);
  put('side', 'Find value');
  const page = listDrafts(db, scope, '  %_ in THIS  ');
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].text, '🌱'.repeat(160));
  assert.equal(readDraft(db, scope, 'main').text, text);
  assert.deepEqual(listDrafts(db, scope, "' OR 1=1 --").items, []);
});
test('requires review when the text changes even at the same time, or if a draft disappears', (t) => {
  const { db, put } = fixture(t);
  put('main', 'version 1');
  const original = readDraft(db, scope, 'main');
  assert.equal(draftMatches(original, readDraft(db, scope, 'main')), true);
  put('main', 'version 2');
  assert.equal(draftMatches(original, readDraft(db, scope, 'main')), false);
  assert.equal(draftMatches(original, { ...original, updatedAt: 'later' }), false);
  put('main', '');
  assert.equal(draftMatches(original, readDraft(db, scope, 'main')), false);
});

test('resolves only the exact original chat with metadata requests that never contain draft content', async () => {
  const requests = [];
  const client = createChatClient({
    request: async (path, method, body) => {
      requests.push({ path, method, body });
      if (path === '/v1/goals/g') return { goalId: 'g', title: 'Goal', state: 'paused' };
      return { sessions: [{ conversationId: 'id-7', title: 'Closed loop', archived: false }] };
    },
  });
  assert.deepEqual(draftTarget('main'), { kind: 'main' });
  assert.deepEqual(await resolveDraftTarget(client, 'main'), { kind: 'main' });
  assert.deepEqual(await resolveDraftTarget(client, 'goal:g'), {
    kind: 'goal',
    goalId: 'g',
    title: 'Goal',
  });
  assert.deepEqual(await resolveDraftTarget(client, 'id-7'), {
    kind: 'conversation',
    conversationId: 'id-7',
    title: 'Closed loop',
  });
  assert.deepEqual(requests, [
    { path: '/v1/goals/g', method: 'GET', body: undefined },
    { path: '/v1/chat/sidechats?limit=1&id=id-7', method: 'GET', body: undefined },
  ]);
});
test('never redirects inactive, missing or read-only chats to Main', async () => {
  for (const record of [
    { conversationId: 's', archived: true },
    { conversationId: 's', archived: false, external: true },
    { conversationId: 's', archived: false, sidechatOrigin: 'external' },
    { conversationId: 'another', archived: false },
    null,
  ]) {
    const c = { sidechats: async () => ({ sessions: record ? [record] : [] }) };
    assert.equal(await resolveDraftTarget(c, 's'), null);
  }
  for (const goal of [
    { goalId: 'g', state: 'achieved' },
    { goalId: 'g', state: 'cancelled' },
    { goalId: 'h', state: 'active' },
  ]) {
    assert.equal(await resolveDraftTarget({ goal: async () => goal }, 'goal:g'), null);
  }
  await assert.rejects(
    resolveDraftTarget(
      {
        goal: async () => {
          throw Error('offline');
        },
      },
      'goal:g',
    ),
    /offline/,
  );
});
