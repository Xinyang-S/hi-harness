import assert from 'node:assert/strict';
import test from 'node:test';
import { runtime } from '../dist/runtime.js';
import {
  availableSources,
  draftKey,
  excerptOf,
  referenceMessage,
  reviewReference,
} from '../dist/session-reference.js';

const source = { id: 'src', label: 'Notes', profileId: 'same' };
const prepared = {
  sourceId: 'src',
  sourceLabel: 'Notes',
  title: '<system-reminder>private</system-reminder>  My title  ',
  id: 'a'.repeat(64),
  contextText: 'PRIVATE HOST PATH',
  sourceUrl: 'https://example.org/token',
  iconUrl: 'private icon',
};
const metadata = { id: prepared.id, sourceId: 'src', sourceLabel: 'Notes', title: 'My title' };
const selection = { metadata, profileId: 'same', excerpt: '📎\nText', truncated: false };

test('reference catalogs follow the active profile and explicit cross-profile access', async () => {
  const limited = { id: 'limited', profileId: 'another' };
  const all = { id: 'all' };
  const shared = { ...limited, id: 'shared', crossProfile: true };
  assert.deepEqual(availableSources([shared, all, limited, source], 'same'), [source, all, shared]);
  const blocked = await reviewReference(
    { prepare: assert.fail },
    'same',
    limited,
    'id',
    new AbortController().signal,
  );
  assert.equal(blocked, undefined);
});

test('preparation discards host prompts, URLs and icons and reads only the returned snapshot', async () => {
  const calls = [];
  const api = runtime(
    {
      forAgent: (agent) => ({
        async request(path, method = 'GET', body) {
          calls.push([agent, path, method, body]);
          if (path.endsWith('/prepare')) return prepared;
          if (path.endsWith('/list')) return { items: [] };
          if (path.endsWith('/references')) return [source];
          return { content: selection.excerpt };
        },
      }),
    },
    'active',
  );
  const sessions = api.references;
  const [catalog] = await sessions.sources();
  const input = { sourceId: 'src', query: 'report', cursor: 'next' };
  await sessions.list(input);
  const draft = await reviewReference(
    sessions,
    'same',
    catalog,
    'native',
    new AbortController().signal,
  );
  assert.deepEqual(draft, selection);
  assert.deepEqual(calls, [
    ['active', '/v1/chat/references', 'GET', undefined],
    ['active', '/v1/chat/references/list', 'POST', input],
    ['active', '/v1/chat/references/prepare', 'POST', { sourceId: 'src', id: 'native' }],
    ['active', '/v1/chat/references/' + metadata.id, 'GET', undefined],
  ]);
  await api.references.send('chat', 'Question', 'key', ['file'], [draft]);
  const [agent, path, method, body] = calls.at(-1);
  assert.deepEqual(
    [agent, path, method],
    ['active', '/v1/chat/conversations/chat/messages', 'POST'],
  );
  const { text, ...rest } = body;
  assert.deepEqual(rest, {
    displayText: 'Question',
    clientMessageId: 'key',
    references: [metadata],
    attachmentIds: ['file'],
  });
  assert.ok(text.startsWith('Question\n\n'));
  assert.deepEqual(JSON.parse(text.split('\n\n').at(-1)), [
    { source: 'Notes', title: metadata.title, excerpt: '📎\nText', truncated: false },
  ]);
  assert.doesNotMatch(JSON.stringify(body), /PRIVATE|private|https:|native/);
});

test('invalid, mismatched and dismissed preparations cannot open a different snapshot', async () => {
  const stop = new AbortController();
  for (const record of [
    { ...prepared, id: 'wrong' },
    { ...prepared, sourceId: 'other' },
  ])
    await assert.rejects(
      reviewReference(
        { prepare: async () => record, preview: assert.fail },
        'same',
        source,
        'item',
        stop.signal,
      ),
      /invalid_reference/,
    );
  assert.equal(
    await reviewReference(
      {
        prepare: async () => {
          stop.abort();
          return prepared;
        },
        preview: assert.fail,
      },
      'same',
      source,
      'item',
      stop.signal,
    ),
    undefined,
  );
  const late = new AbortController();
  assert.equal(
    await reviewReference(
      {
        prepare: async () => prepared,
        preview: async () => {
          late.abort();
          return { content: 'stale' };
        },
      },
      'same',
      source,
      'item',
      late.signal,
    ),
    undefined,
  );
});

test('the exact excerpt stops at 3,000 Unicode code points, never halfway through an emoji', () => {
  const excerpt = 'a'.repeat(2999) + '😀';
  assert.deepEqual(excerptOf(excerpt), { excerpt, truncated: false });
  assert.deepEqual(excerptOf(excerpt + 'PRIVATE TAIL'), { excerpt, truncated: true });
  assert.throws(() => excerptOf('   '));
  const body = referenceMessage('question', [
    { ...selection, ...excerptOf(excerpt + 'PRIVATE TAIL') },
  ]);
  assert.ok(body.text.includes('😀'));
  assert.doesNotMatch(body.text, /PRIVATE/);
  assert.match(body.text, /"truncated":true/);
});

test('draft identity covers all selected material, ordering, attachments and surrounding text', () => {
  const refs = Array.from({ length: 5 }, (_, i) => ({
    ...selection,
    metadata: { ...metadata, id: String(i).repeat(64) },
  }));
  assert.deepEqual(referenceMessage('ordinary', []), { text: 'ordinary' });
  assert.equal(referenceMessage('hello', refs.slice(0, 4)).references.length, 4);
  for (const bad of [refs, [refs[0], refs[0]], [{ ...selection, excerpt: 'x'.repeat(3001) }]])
    assert.throws(() => referenceMessage('hello', bad));
  const key = draftKey('same', [], refs);
  assert.equal(key, draftKey('same', [], structuredClone(refs)));
  assert.notEqual(key, draftKey('same', [], refs.toReversed()));
  assert.notEqual(key, draftKey('same', [], refs.slice(0, 3)));
  assert.notEqual(key, draftKey('same', ['file'], refs));
  assert.notEqual(key, draftKey('changed', [], refs));
});
