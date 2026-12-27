import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compileMemoryInjection,
  localRecallItem,
} from '../dist/bootstrap/memory/memory-context.js';

const context = {
  scope: { tenantId: 't', accountId: 'a', agentId: 'g' },
  principalId: 'a',
  requestId: 'r',
  traceId: 'r',
};

test('compileMemoryInjection returns display summaries for emitted memories and strips generated prefix', async () => {
  const longContent = 'RSI stands for Recursive Self-Improvement. '.repeat(8);
  const first = await compileMemoryInjection(context, {
    query: 'What is RSI?',
    now: '2026-12-11T09:00:00Z',
    recalls: [
      {
        source: 'pa',
        partial: false,
        items: [
          {
            memoryId: 'generated:mem-rsi',
            title: 'RSI definition',
            content: longContent,
            occurredAt: '2026-12-09',
            confidence: 0.92,
          },
          {
            memoryId: 'doc-plain',
            content: 'Plain local document note.',
            confidence: 0.85,
          },
        ],
      },
      {
        source: 'remote',
        partial: false,
        items: [
          {
            readPath: 'memory/notes.md',
            title: 'Remote note',
            content: 'Line one\n\nLine two',
            occurredAt: '2026-12-01',
            confidence: 0.8,
          },
        ],
      },
    ],
  });

  assert.equal(first.recalledMemories.length, 3);
  assert.deepEqual(first.initialRecalledMemories, first.recalledMemories);

  const [generatedItem, plainItem, remoteItem] = first.recalledMemories;
  assert.equal(generatedItem.source, 'local');
  assert.equal(generatedItem.memoryId, 'mem-rsi');
  assert.equal(generatedItem.path, 'local/generated:mem-rsi');
  assert.equal(generatedItem.title, 'RSI definition');
  assert.equal(generatedItem.occurredAt, '2026-12-09');
  assert.ok(generatedItem.excerpt.endsWith('…'));
  assert.equal(Array.from(generatedItem.excerpt).length, 161);

  assert.equal(plainItem.source, 'local');
  assert.equal(plainItem.memoryId, undefined);
  assert.equal(plainItem.path, 'local/doc-plain');
  assert.equal(plainItem.excerpt, 'Plain local document note.');

  assert.equal(remoteItem.source, 'remote');
  assert.equal(remoteItem.memoryId, undefined);
  assert.equal(remoteItem.path, 'remote/memory/notes.md');
  assert.equal(remoteItem.excerpt, 'Line one Line two');

  // Within the conversation sliding window, repeated memories are suppressed for both
  // continuation and fresh-session initial inputs until the window expires or compacts.
  const second = await compileMemoryInjection(context, {
    query: 'What is RSI?',
    now: '2026-12-11T09:05:00Z',
    previous: first.window,
    recalls: [
      {
        source: 'pa',
        partial: false,
        items: [
          {
            memoryId: 'generated:mem-rsi',
            title: 'RSI definition',
            content: longContent,
            occurredAt: '2026-12-09',
            confidence: 0.92,
          },
        ],
      },
    ],
  });
  assert.deepEqual(second.recalledMemories, []);
  assert.deepEqual(second.initialRecalledMemories, []);

  // Once the time window (>30m) elapses, the memory ages out and can be recalled again.
  const expired = await compileMemoryInjection(context, {
    query: 'What is RSI?',
    now: '2026-12-11T09:31:00Z',
    previous: second.window,
    recalls: [
      {
        source: 'pa',
        partial: false,
        items: [
          {
            memoryId: 'generated:mem-rsi',
            title: 'RSI definition',
            content: longContent,
            occurredAt: '2026-12-09',
            confidence: 0.92,
          },
        ],
      },
    ],
  });
  assert.equal(expired.recalledMemories.length, 1);
  assert.equal(expired.recalledMemories[0].memoryId, 'mem-rsi');
  assert.deepEqual(expired.initialRecalledMemories, expired.recalledMemories);
});

test('only a host-filtered generated document supplies a revision, even when a plugin uses the same name', async () => {
  const source = { kind: 'generated-memory', version: '23' };
  const item = {
    memoryId: 'generated:local',
    revision: 84,
    content: 'A saved schedule',
    confidence: 0.92,
    source,
  };
  const local = localRecallItem(item, true);
  assert.equal(local.documentRevision, 23);
  assert.equal(localRecallItem(item, false).documentRevision, undefined);
  for (const version of [undefined, '023', '0', '2.1', '9007199254740992']) {
    assert.equal(
      localRecallItem({ ...item, source: { ...source, version } }, true).documentRevision,
      undefined,
    );
  }
  assert.equal(
    localRecallItem({ ...item, source: { kind: 'custom', version: '1' } }, true).documentRevision,
    undefined,
  );
  const trusted = { source: 'pa', partial: false, items: [local] };
  const compile = (options) =>
    compileMemoryInjection(context, { query: 'schedule', recalls: [], ...options });
  const current = await compile({ local: trusted });
  assert.equal(current.recalledMemories[0].documentRevision, 23);
  const old = await compile({ recalls: [trusted] });
  assert.equal(old.recalledMemories[0].documentRevision, undefined);
  assert.equal(current.text, old.text);
  assert.equal(current.initialText, old.initialText);
  assert.deepEqual(current.hashes, old.hashes);
  const plugin = {
    source: 'local',
    partial: false,
    items: [{ ...local, confidence: 0.98, documentRevision: 55 }],
  };
  const replaced = await compile({ local: trusted, recalls: [plugin] });
  assert.equal(replaced.recalledMemories.length, 1);
  assert.equal(replaced.recalledMemories[0].documentRevision, undefined);
  const remote = await compile({ recalls: [{ ...plugin, source: 'remote' }] });
  assert.equal(remote.recalledMemories[0].memoryId, undefined);
  assert.equal(remote.recalledMemories[0].documentRevision, undefined);
});
