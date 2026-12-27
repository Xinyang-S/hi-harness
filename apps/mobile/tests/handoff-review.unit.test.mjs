import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
// Resolve the two extensionless imports as Metro does.
const hooks = registerHooks({
  resolve(id, context, next) {
    return next(
      id === '../chat/sidechats' || id === '../chat/sidechat-folders' ? id + '.js' : id,
      context,
    );
  },
});
const { currentState, handoffRows, handoffView, receiptTime } = await import(
  '../dist/features/drawer/handoff-review.js'
);
hooks.deregister();

const receivedAt = '2026-01-15T13:42:31.000Z';
const reportedAt = '2026-01-15T13:43:01.000Z';
const project = { id: 'a', name: 'Travel' };
const nested = { id: 'b', name: 'Japan', parentId: 'a' };
const received = { status: 'received', turnId: 'T-1', receivedAt };
const reported = { ...received, turnId: 'T-2', status: 'reported', reportedAt };
const first = {
  conversationId: 'one',
  title: 'Compare hotels',
  profileId: 'home',
  folderId: 'b',
  handoff: received,
  status: 'done',
};
const second = {
  ...first,
  conversationId: 'two',
  profileId: 'work',
  handoff: reported,
  status: 'running',
  archived: true,
};
const waiting = {
  ...first,
  conversationId: 'three',
  folderId: null,
  repo: 'Other',
  handoff: { status: 'pending' },
  autoSettled: true,
};
const workspace = {
  sessions: [first, second, waiting],
  folders: [project, nested],
  sources: [
    { profileId: 'home', kind: 'codex' },
    { profileId: 'work', kind: 'pi' },
  ],
};

test('only known dispatched results count, once per conversation, including archived chats', () => {
  assert.deepEqual(handoffRows(null), []);
  const rows = handoffRows({
    ...workspace,
    sessions: [
      ...workspace.sessions,
      first,
      { ...first, conversationId: 'native', handoff: undefined },
      { ...first, conversationId: 'external', external: true },
      { ...first, conversationId: 'also-external', sidechatOrigin: 'external' },
      { ...first, conversationId: 'future', handoff: { status: 'unknown' } },
    ],
  });
  assert.deepEqual(
    rows.map((r) => r.item.conversationId),
    ['one', 'two', 'three'],
  );
  assert.deepEqual(handoffView(rows, '', null).counts, { pending: 1, received: 1, reported: 1 });
});

test('project scope follows nested folders and virtual repositories', () => {
  const rows = handoffRows(workspace, project);
  assert.equal(rows[0].folder, 'Travel / Japan');
  assert.deepEqual(
    rows.map((r) => r.item),
    [first, second],
  );
  assert.deepEqual(
    handoffRows(workspace, { id: 'repo:Other', name: 'Other', virtual: true }).map((r) => r.item),
    [waiting],
  );
});

test('search and counts respect source and dispatched turn even for identical titles', () => {
  const rows = handoffRows(workspace);
  const result = handoffView(rows, '   CoMPare   Japan ', 'received');
  assert.deepEqual(
    result.items.map((r) => r.item),
    [first],
  );
  assert.deepEqual(result.counts, { pending: 0, received: 1, reported: 1 });
  assert.deepEqual(
    handoffView(rows, 'work Pi t-2', null).items.map((r) => r.item),
    [second],
  );
  assert.deepEqual(handoffView(rows, 'home T-2', null).items, []);
  assert.deepEqual(
    handoffView(rows, '  ', 'pending').items.map((r) => r.item),
    [waiting],
  );
});

test('current activity and settlement never imply receipt or reporting', () => {
  const translate = (key) => key;
  const rows = handoffRows(workspace);
  assert.equal(currentState(rows[1].item, translate), 'chat.sidechat.working');
  assert.equal(rows[1].receipt.status, 'reported');
  assert.equal(currentState(rows[2].item, translate), 'chat.sidechat.settled');
  assert.deepEqual(rows[2].receipt, { status: 'pending' });
  assert.equal(
    currentState({ ...waiting, status: 'attention' }, translate),
    'chat.sidechat.attention',
  );
  assert.equal(currentState({ ...first, status: 'review' }, translate), 'chat.sidechat.review');
  assert.equal(currentState({ ...first, status: undefined }, translate), 'handoff.noState');
});

test('missing timestamps remain unknown and valid dates use the selected locale', () => {
  for (const value of ['invalid', '', undefined]) assert.equal(receiptTime(value, 'en'), '—');
  for (const language of ['en', 'zh-CN'])
    assert.equal(receiptTime(reportedAt, language), new Date(reportedAt).toLocaleString(language));
});
