import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterTimeline,
  timelineEntries,
  timelinePage,
  timelineProject,
  timelineRowLimit,
  timelineSourceNames,
} from './reference-timeline-data.js';
const source = { label: 'Codex', id: 'c:1', profileId: 'work' };
const other = { label: 'Codex', id: 'c:2', profileId: 'home' };
const item = { id: 'same', title: 'Build report', project: { id: '/srv/alpha/app', name: 'app' } };

test('independent profile ids and directories disambiguate identical names', async () => {
  const names = timelineSourceNames([source, other]);
  assert.equal(names.get(source.id), 'Codex · work');
  assert.equal(names.get(other.id), 'Codex · home');
  const a = await timelinePage(source, async () => ({ items: [item] }));
  const b = await timelinePage(other, async () => ({
    items: [{ ...item, project: { id: 'D:\\beta\\app', name: 'app' } }],
  }));
  const entries = timelineEntries([a, b]);
  assert.equal(new Set(entries.map((entry) => entry.key)).size, 2);
  assert.equal(filterTimeline(entries, 'ALPHA build', '', '')[0]?.source.id, source.id);
  assert.equal(filterTimeline(entries, 'beta report', '', '')[0]?.source.id, other.id);
  assert.equal(timelineProject({ ...item, project: { id: 'opaque', name: 'app' } }), 'app');
});

test('range includes the entire last local day and keeps unknown dates only in unfiltered results', async () => {
  const midnight = new Date(2026, 2, 8, 0, 0).getTime();
  const next = new Date(2026, 2, 9, 0, 0).getTime();
  const times = [midnight - 1, midnight, next - 1, next];
  const page = await timelinePage(source, async () => ({
    items: [
      { ...item, updatedAt: 'not-a-date' },
      ...times.map((at, i) => ({ ...item, id: String(i), updatedAt: new Date(at).toISOString() })),
    ],
  }));
  const rows = timelineEntries([page]);
  assert.deepEqual(
    rows.map((row) => row.item.id),
    ['3', '2', '1', '0', 'same'],
  );
  const day = '2026-03-08';
  assert.deepEqual(
    filterTimeline(rows, '', day, day).map((row) => row.item.id),
    ['2', '1'],
  );
  assert.deepEqual(
    filterTimeline(rows, '', day, '').map((row) => row.item.id),
    ['3', '2', '1'],
  );
  assert.deepEqual(
    filterTimeline(rows, '', '', day).map((row) => row.item.id),
    ['2', '1', '0'],
  );
  assert.deepEqual(filterTimeline(rows, '', '2026-03-09', day), []);
});

test('source pages retain unique rows and stop on a repeated cursor', async () => {
  const first = await timelinePage(source, async () => ({ items: [item], nextCursor: 'p' }));
  const calls: unknown[] = [];
  const second = await timelinePage(
    source,
    async (input) => {
      calls.push(input);
      return { items: [{ ...item, title: 'Updated' }], nextCursor: 'p' };
    },
    first,
  );
  assert.deepEqual(calls, [{ sourceId: source.id, query: '', cursor: 'p' }]);
  assert.equal(second.rows.length, 1);
  assert.equal(second.rows[0]?.title, 'Updated');
  assert.equal(second.state, 'limited');
  await assert.rejects(
    () => timelinePage(other, async () => ({ items: [] }), first),
    /timeline_source_changed/,
  );
  assert.equal(await timelinePage(source, async () => ({ items: [] }), second), second);
});

test('failure on a later page clears stale metadata and the source cursor before retry', async () => {
  const first = await timelinePage(source, async () => ({ items: [item], nextCursor: 'p' }));
  const failed = await timelinePage(
    source,
    async () => {
      throw new Error('private');
    },
    first,
  );
  assert.deepEqual(failed, { source, rows: [], cursors: [], state: 'failed' });
  const recovered = await timelinePage(
    source,
    async (input) => ({ items: input.cursor ? [] : [item] }),
    failed,
  );
  assert.equal(recovered.state, 'complete');
  assert.deepEqual(recovered.rows, [item]);
});

test('large pages and empty continuations stay bounded', async () => {
  const page = await timelinePage(source, async () => ({
    items: Array.from({ length: timelineRowLimit + 1 }, (_, i) => ({ ...item, id: String(i) })),
  }));
  assert.equal(page.rows.length, timelineRowLimit);
  assert.equal(page.state, 'limited');
  let calls = 0;
  const read = async () => ({ items: [], nextCursor: String(++calls) });
  let next = await timelinePage(source, read);
  for (let i = 0; i < 30; i++) next = await timelinePage(source, read, next);
  assert.equal(next.state, 'limited');
  assert.equal(calls, 20);
});
