import test from 'node:test';
import assert from 'node:assert/strict';
import { transcriptScan } from './transcript-scan.js';
const sources = ['A', 'B', 'link'].map((id) => ({
  id,
  label: id,
  ...(id !== 'link' && { transcriptSearch: true as const }),
}));
const signal = new AbortController().signal;
const notify = () => {};
const result = {
  kind: 'match' as const,
  count: 1,
  match: 'one',
  prefix: '',
  suffix: '',
  occurrence: 1,
  title: 'Review',
  revision: 'r',
  more: false,
};

test('interleave native profiles, deduplicate sessions per source and continue ten reads at a time', async () => {
  const calls: string[] = [];
  const scan = transcriptScan(
    sources,
    'one',
    '',
    async ({ sourceId }) => {
      assert.notEqual(sourceId, 'link');
      return {
        items: [
          ...Array.from({ length: 7 }, (_, id) => ({ id: String(id), title: 'Chat' })),
          { id: '0', title: 'Duplicate' },
        ],
      };
    },
    async ({ sourceId, id }) => {
      calls.push(sourceId + id);
      return result;
    },
  );
  await scan.next(signal, notify);
  assert.deepEqual(calls, ['A0', 'B0', 'A1', 'B1', 'A2', 'B2', 'A3', 'B3', 'A4', 'B4']);
  assert.equal(scan.progress().more, true);
  await scan.next(signal, notify);
  assert.equal(scan.progress().more, false);
  assert.equal(scan.progress().hits.length, 14);
  assert.equal(calls.length, 14);
});

test('skip unseen projects and keep a missing source or repeated cursor from obscuring other matches', async () => {
  const scan = transcriptScan(
    sources,
    'one',
    'library',
    async ({ sourceId, cursor }) => {
      if (sourceId === 'A') throw Error('gone');
      return {
        items: cursor
          ? [{ id: '3', title: 'New', project: { id: 'other', name: 'Library' } }]
          : [
              { id: '1', title: 'Skipped' },
              { id: '2', title: 'Selected', project: { id: '/Library/src', name: 'src' } },
            ],
        nextCursor: 'same',
      };
    },
    async ({ id }) => {
      if (id === '1') assert.fail();
      if (id === '2') throw Error('deleted');
      return result;
    },
  );
  await scan.next(signal, notify);
  assert.equal(scan.progress().failed, 3);
  assert.equal(scan.progress().examined, 1);
  assert.equal(scan.progress().skipped, 1);
  assert.equal(scan.progress().hits[0]?.item.id, '3');
  assert.equal(scan.progress().more, false);
});

test('resume the interrupted read without accepting delayed content', async () => {
  const stop = new AbortController();
  let calls = 0;
  const scan = transcriptScan(
    sources.slice(0, 1),
    'word',
    '',
    async () => ({ items: [{ id: '1', title: 'One' }] }),
    async () => {
      if (!calls++) stop.abort();
      return result;
    },
  );
  await assert.rejects(scan.next(stop.signal, notify), { name: 'AbortError' });
  assert.equal(scan.progress().hits.length, 0);
  await scan.next(signal, notify);
  assert.equal(calls, 2);
  assert.equal(scan.progress().hits.length, 1);
});

test('bound sparse reads and retained matches', async () => {
  let pages = 0;
  const sparse = transcriptScan(
    sources,
    'word',
    '',
    async () => ({ items: [], nextCursor: String(++pages) }),
    async () => result,
  );
  await sparse.next(signal, notify);
  assert.equal(pages, 10);
  assert.equal(sparse.progress().more, true);
  const full = transcriptScan(
    sources,
    'word',
    '',
    async () => ({
      items: Array.from({ length: 500 }, (_, i) => ({ id: String(i), title: String(i) })),
    }),
    async () => result,
  );
  for (let i = 0; i < 12; i++) await full.next(signal, notify);
  assert.equal(full.progress().hits.length, 100);
  assert.equal(full.progress().more, false);
});
