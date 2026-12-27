import test from 'node:test';
import assert from 'node:assert/strict';
import { ConversationDrafts, emptyComposerDraft } from './composer-draft.js';
import type { LocalSearchContext } from './conversation-search.js';
import { findDrafts } from './draft-search.js';

const context: LocalSearchContext = {
  agentName: 'Personal assistant',
  mainPreview: 'Older published message',
  goals: [
    {
      goalId: 'report',
      title: 'Weekly release',
      description: 'hidden account details',
      state: 'active',
      domain: null,
      kind: 'ongoing',
      revision: 1,
    },
  ],
  sidechats: [
    {
      conversationId: 'side',
      title: 'Build logs',
      folderId: null,
      archived: false,
      profileId: 'p',
      createdAt: '',
      summaryLine: 'Last published reply',
    },
  ],
};
function index() {
  const drafts = new ConversationDrafts();
  drafts.rememberChat(null, 'home-id');
  drafts.rememberChat('report', 'goal-chat-id');
  drafts.set('home-id', { ...emptyComposerDraft, text: 'My main draft' });
  drafts.set('goal-chat-id', { ...emptyComposerDraft, text: 'Update the summary' });
  drafts.set('side', { ...emptyComposerDraft, text: 'See earlier failures' });
  return drafts;
}

test('unsent results use the real destination and most recently edited order', () => {
  const drafts = index();
  assert.deepEqual(
    findDrafts('', drafts, context).map((item) => [
      item.targetKind,
      item.conversationId,
      item.goalId,
    ]),
    [
      ['history', 'side', undefined],
      ['goal', 'goal-chat-id', 'report'],
      ['main', 'home-id', undefined],
    ],
  );
  assert.equal(findDrafts('weekly RELEASE', drafts, context)[0]?.goalId, 'report');
  assert.equal(findDrafts('BUILD LOGS', drafts, context)[0]?.conversationId, 'side');
  const text = 'a'.repeat(150) + '  Exact\n\n  match  ' + 'b'.repeat(200);
  drafts.set('home-id', { ...emptyComposerDraft, text });
  const hit = findDrafts('exact match', drafts, context)[0]!;
  assert.match(hit.snippet!, /^….*Exact match.*…$/);
  assert.ok(hit.snippet!.length <= 122);
  assert.equal(findDrafts('', drafts, context)[0]?.key, hit.key);
  assert.equal(drafts.get('home-id').text, text);
});

test('the search projection excludes private context, attachment names and paths, references and prior messages', () => {
  const drafts = new ConversationDrafts();
  drafts.set('side', {
    text: '  ',
    attachments: [{ kind: 'image', name: 'private.png', path: '/private.png' }],
    references: [
      {
        id: 'ref',
        title: 'private source',
        sourceId: 'notes',
        sourceLabel: 'private notes',
        contextText: 'private excerpt',
      },
    ],
  });
  drafts.rememberChat(null, 'home-id');
  drafts.set('home-id', {
    ...emptyComposerDraft,
    text: 'Visible',
    contextText: 'private material',
    shortcut: { text: 'Visible', guide: 'private guidance' },
  });
  const hits = findDrafts('', drafts, context);
  assert.equal(hits.length, 2);
  assert.ok(hits[1]?.snippet?.includes('1'));
  assert.doesNotMatch(JSON.stringify([hits, drafts.previews()]), /private|published|hidden/);
  for (const query of ['private', 'published', 'hidden', 'notes', 'png', 'ref'])
    assert.deepEqual(findDrafts(query, drafts, context), []);
});

test('unavailable, archived, external and replaced chats never borrow a route', () => {
  const drafts = index();
  drafts.rememberChat(null, 'new-main-id');
  const side = context.sidechats[0]!;
  for (const sidechats of [
    [],
    [{ ...side, archived: true }],
    [{ ...side, external: true }],
    [{ ...side, sidechatOrigin: 'external' as const }],
  ]) {
    assert.deepEqual(findDrafts('', drafts, { ...context, goals: [], sidechats }), []);
  }
  assert.deepEqual(findDrafts('', new ConversationDrafts(), context), []);
});

test('clearing, restoration and an intervening edit update only this draft store', () => {
  const drafts = index(),
    other = index();
  const original = drafts.get('side');
  const versions: number[] = [];
  const unsubscribe = drafts.subscribe(() => versions.push(drafts.version()));
  drafts.set('side', emptyComposerDraft);
  assert.equal(findDrafts('failures', drafts, context).length, 0);
  assert.equal(drafts.restoreUnsent('side', original), true);
  assert.equal(findDrafts('failures', drafts, context).length, 1);
  drafts.set('side', { ...emptyComposerDraft, text: 'newer' });
  assert.equal(drafts.restoreUnsent('side', original), false);
  assert.equal(findDrafts('failures', drafts, context).length, 0);
  assert.equal(findDrafts('failures', other, context).length, 1);
  assert.equal(new Set(versions).size, 3);
  unsubscribe();
  drafts.set('side', { ...emptyComposerDraft, text: '   ' });
  assert.equal(findDrafts('build', drafts, context).length, 0);
  assert.equal(versions.length, 3);
});
