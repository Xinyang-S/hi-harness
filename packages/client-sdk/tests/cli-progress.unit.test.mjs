import assert from 'node:assert/strict';
import test from 'node:test';
import { progressCommand } from '../dist/cli-progress.js';

const report = (seq, kind = 'update') => ({
  updateId: 'report-' + seq,
  goalId: 'release',
  goalTitle: 'Release',
  seq,
  title: 'Build ' + seq,
  kind,
  preview: 'Review',
  publishedAt: '2026-01-03T10:00:00Z',
  hasDetail: true,
});
const execute = (command, args, page) =>
  progressCommand(command, args, () => ({
    goalUpdatesFeedV2: async () => page,
    goalUpdateDetailV2: async () => page,
  }));

test('invalid progress positions, flags and scopes fail without a request', async () => {
  let calls = 0;
  for (const [command, ...args] of [
    ['mark-read'],
    ['list', '2'],
    ['list', '--days', '0'],
    ['list', '--days', '15'],
    ['list', '--limit', '0'],
    ['list', '--limit', '101'],
    ['list', '--goal', 'a/b'],
    ['list', '--days', '2', '--days', '2'],
    ['list', '--timezone', 'No/Zone'],
    ['list', '--cursor', 'c', '--timezone', 'UTC'],
    ['list', '--cursor', 'token\nsecret'],
    ['since'],
    ['since', '-1'],
    ['since', '3.1'],
    ['since', '9007199254740992'],
    ['since', '2', '--cursor', 'token'],
    ['since', '2', '--days', '2'],
    ['show', 'id', '--limit', '1'],
    ['show', '../x'],
    ['show', 'id', 'more'],
    ['show'],
  ])
    await assert.rejects(
      progressCommand(command, args, () => {
        calls++;
      }),
      /Invalid progress arguments/,
    );
  assert.equal(calls, 0);
});

test('history pages keep report order while incremental reads follow write order including late reports', async () => {
  const calls = [];
  const items = [
    report(7, 'risk'),
    { ...report(12, 'insight'), publishedAt: '2025-12-29T02:00:00Z' },
    report(4),
  ];
  const execute = (command, args) =>
    progressCommand(command, args, () => ({
      goalUpdatesFeedV2: async (input) => {
        calls.push(input);
        return { items, latestSeq: 12 };
      },
    }));
  const history = await execute('list', [
    '--goal',
    'release',
    '--days',
    '14',
    '--limit',
    '100',
    '--timezone',
    'Asia/Shanghai',
  ]);
  assert.deepEqual(
    history.items.map((item) => item.seq),
    [7, 12, 4],
  );
  assert.equal(history.latestSeq, 12);
  const updates = await execute('since', ['3', '--goal', 'release']);
  assert.deepEqual(
    updates.items.map((item) => item.seq),
    [4, 7, 12],
  );
  assert.deepEqual(updates.counts, { risk: 1, update: 1, insight: 1 });
  assert.equal(updates.nextAfterSeq, 12);
  assert.deepEqual(calls, [
    { goalId: 'release', days: 14, limit: 100, timezone: 'Asia/Shanghai' },
    { goalId: 'release', afterSeq: 3, limit: 30 },
  ]);
});

test('invalid pages cannot advance or rewind a saved sequence', async () => {
  const base = { items: [report(3)], latestSeq: 3 };
  const failure = /Could not verify progress/;
  for (const invalid of [
    { latestSeq: 5 },
    { latestSeq: 1 },
    { latestSeq: '3' },
    { items: [] },
    { items: [], latestSeq: 2, hasMoreNewer: true },
    { items: [report(1)] },
    { items: [report(3), report(3)] },
    { items: [report(3, 'unknown')] },
    { items: [{ ...report(3), goalId: 'another' }] },
    { nextCursor: 'older' },
    { hasMoreNewer: 'yes' },
  ])
    await assert.rejects(
      execute('since', ['2', '--goal', 'release'], { ...base, ...invalid }),
      failure,
    );
  await assert.rejects(
    execute('list', ['--cursor', 'more'], { ...base, nextCursor: 'more' }),
    failure,
  );
  await assert.rejects(
    execute('show', ['other'], {
      ...base.items[0],
      content: 'private',
      attachments: [],
      inlineImages: [],
      evidenceRefs: [],
    }),
    failure,
  );
});

test('report details project only public text and counts and neutralize terminal controls', async () => {
  const detail = {
    ...report(3),
    content: 'one\ntwo\u001b[1m',
    evidenceRefs: ['private-ref'],
    attachments: [{ ref: 'private-attachment' }],
    inlineImages: [{ url: 'private-url' }],
    card: {
      title: 'Readiness',
      metrics: [{ label: 'Work', value: '2', target: '3', note: 'Check\u202e', extra: 'private' }],
    },
    token: 'private-secret',
  };
  const result = await execute('show', ['report-3', '--goal', 'release'], detail);
  assert.equal(result.content, 'one\ntwo\ufffd[1m');
  assert.equal(result.card.metrics[0].note, 'Check\ufffd');
  assert.equal(result.inlineImageCount, 1);
  assert.equal(result.evidenceCount, 1);
  assert.equal(result.attachmentCount, 1);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  const list = await execute('list', [], {
    items: [{ ...report(3), firstAttachment: { name: 'private' }, cover: { url: 'private' } }],
    latestSeq: 3,
  });
  assert.doesNotMatch(JSON.stringify(list), /private/);
  await assert.rejects(
    progressCommand('list', [], () => ({
      goalUpdatesFeedV2: async () => {
        throw Error('private');
      },
    })),
    (error) => !error.message.includes('private'),
  );
});
