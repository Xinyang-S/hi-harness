import assert from 'node:assert/strict';
import test from 'node:test';
import type { MemoryConflict, MemoryFact } from '@hi-harness/contracts';
import { readConflictEvidence, surroundingText } from './conflict-evidence.js';

const document = {
  memoryId: 'plan',
  revision: 2,
  status: 'active' as const,
  content: '🚀 Lin owns Atlas. Lin does not own Atlas.',
  source: { kind: 'note', id: 'note' },
};

function fact(text: string, polarity: MemoryFact['polarity']): MemoryFact {
  const start = document.content.indexOf(text);
  return {
    memoryId: document.memoryId,
    revision: document.revision,
    chunkId: 'chunk',
    factId: polarity,
    statement: text,
    predicate: 'responsible_for',
    subject: { type: 'ACTOR', name: 'Lin', subtype: 'person' },
    status: 'current',
    polarity,
    quotes: [{ start, end: start + text.length, text }],
  };
}
const left = fact('Lin owns Atlas', 'affirmed');
const right = fact('Lin does not own Atlas', 'negated');
const pair: MemoryConflict = { reason: 'opposite_polarity', left, right };
const other = { ...pair, right: { ...right, memoryId: 'handoff' } };
const noRequest = async () => assert.fail('unexpected source read');

test('two passages in one memory use the stored UTF-16 spans without a second request', async () => {
  const evidence = await readConflictEvidence(document, pair, noRequest);
  assert.equal(evidence?.left.source, document);
  assert.equal(evidence?.right.source, document);
  assert.equal(evidence?.right.fact.statement, 'Lin does not own Atlas');
});

test('only fetch the selected counterpart and require the same source, revision and quoted text', async () => {
  const handoff = { ...document, memoryId: 'handoff' };
  const calls: string[] = [];
  const result = await readConflictEvidence(document, other, async (id) => {
    calls.push(id);
    return handoff;
  });
  assert.deepEqual(calls, ['handoff']);
  assert.equal(result?.right.source, handoff);
  for (const value of [
    document,
    { ...handoff, revision: 3 },
    { ...handoff, content: 'Revised' },
    { memoryId: 'handoff', revision: 3, status: 'deleted' as const },
  ])
    assert.equal(await readConflictEvidence(document, other, async () => value), undefined);
});

test('discard stale, unrelated or ungrounded evidence before reading another source', async () => {
  for (const invalid of [
    { ...left, revision: 1 },
    { ...left, memoryId: 'unrelated' },
    { ...left, polarity: 'uncertain' as const },
    { ...left, polarity: 'negated' as const },
    { ...left, quotes: [] },
    { ...left, quotes: [{ start: 0, end: 1, text: 'incorrect' }] },
    { ...left, quotes: [{ start: -1, end: 1, text: 'x' }] },
  ])
    assert.equal(
      await readConflictEvidence(document, { ...other, left: invalid }, noRequest),
      undefined,
    );
});

test('surrounding text stays anchored to the cited occurrence and keeps emoji intact', () => {
  const prefix = 'a🚀' + 'x'.repeat(119);
  const suffix = 'y'.repeat(119) + '🌍z';
  const text = prefix + 'Atlas' + suffix;
  assert.deepEqual(surroundingText(text, prefix.length, prefix.length + 5), {
    before: '…' + prefix.slice(1),
    after: suffix.slice(0, -1) + '…',
  });
  assert.deepEqual(surroundingText('Atlas or Atlas?', 9, 14), { before: 'Atlas or ', after: '?' });
});
