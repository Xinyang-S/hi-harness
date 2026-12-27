import assert from 'node:assert/strict';
import test from 'node:test';
import type { MemoryGraphResult } from '@hi-harness/contracts';
import { memoryConnection } from './memory-connection.js';

type Fact = MemoryGraphResult['facts'][number];
type Link = [from: string, to: string, status?: Fact['status'], polarity?: Fact['polarity']];
function graph(links: Link[]): MemoryGraphResult {
  const entities = new Map<string, string[]>();
  const edges = links.map(([from, to], index) => {
    const id = 'f' + index;
    for (const node of [from, to]) entities.set(node, [...(entities.get(node) ?? []), id]);
    return { from, to, id, factId: id, predicate: 'related_to' as const };
  });
  const actor = (name: string) => ({ type: 'ACTOR' as const, name, subtype: 'person' });
  return {
    enabled: true,
    hasMore: true,
    edges,
    nodes: [...entities].map(([id, factIds]) => ({ ...actor('Same name'), id, factIds })),
    facts: edges.map(({ factId, predicate, from, to }, index) => ({
      memoryId: 'doc' + index,
      revision: 1,
      chunkId: 'chunk',
      factId,
      predicate,
      statement: from + ' and ' + to,
      subject: actor(from),
      object: actor(to),
      status: links[index]![2] ?? 'current',
      polarity: links[index]![3] ?? 'affirmed',
      quotes: [],
      source: { kind: 'local', id: factId },
      type: null,
    })),
  };
}
const endpoints = { from: 'alice', to: 'ben', includeProposals: false };

test('walks either way without reversing subjects, open sources or conditions', () => {
  const data = graph([
    ['alice', 'z'],
    ['ben', 'z'],
    ['alice', 'a'],
    ['a', 'z'],
    ['z', 'z'],
  ]);
  const before = structuredClone(data);
  const path = memoryConnection(data, endpoints)!;
  assert.deepEqual(
    path.nodes.map((n) => n.id),
    ['alice', 'z', 'ben'],
  );
  assert.deepEqual(
    path.edges.map((e) => [e.from, e.to]),
    [
      ['alice', 'z'],
      ['ben', 'z'],
    ],
  );
  assert.deepEqual(
    path.facts.map((f) => f.memoryId),
    ['doc0', 'doc1'],
  );
  assert.deepEqual(path.nodes[1]?.factIds, ['f0', 'f1']);
  assert.equal(path.hasMore, true);
  assert.deepEqual(data, before);
});

test('defaults to confirmed links and only admits proposed facts on request', () => {
  const data = graph([
    ['alice', 'ben', 'proposed'],
    ['alice', 'z'],
    ['ben', 'z'],
  ]);
  assert.equal(memoryConnection(data, endpoints)?.edges.length, 2);
  assert.equal(
    memoryConnection(data, { ...endpoints, includeProposals: true })?.facts[0]?.status,
    'proposed',
  );
  for (const [status, polarity] of [
    ['cancelled', 'affirmed'],
    ['superseded', 'affirmed'],
    ['unknown', 'affirmed'],
    ['current', 'negated'],
    ['proposed', 'uncertain'],
    ['current', 'uncertain'],
  ] as const) {
    assert.equal(
      memoryConnection(graph([['alice', 'ben', status, polarity]]), {
        ...endpoints,
        includeProposals: true,
      }),
      null,
    );
  }
});

test('does not infer relationships through mentions, scalar leaves or absent evidence', () => {
  const data = graph([
    ['alice', 'bridge'],
    ['ben', 'bridge'],
  ]);
  const mention = { ...data.edges[0]!, predicate: 'mentions' as const };
  assert.equal(memoryConnection({ ...data, edges: [mention, data.edges[1]!] }, endpoints), null);
  const nodes = data.nodes.map((n) => (n.id === 'bridge' ? { ...n, type: 'FACT' as const } : n));
  assert.equal(memoryConnection({ ...data, nodes }, endpoints), null);
  assert.equal(
    memoryConnection({ ...data, nodes: data.nodes.filter((n) => n.id !== 'bridge') }, endpoints),
    null,
  );
  assert.equal(memoryConnection({ ...data, facts: data.facts.slice(1) }, endpoints), null);
  assert.equal(memoryConnection({ ...data, enabled: false }, endpoints), null);
});

test('keeps equal-length ties in graph order and never joins names or cycles', () => {
  const data = graph([
    ['alice', 'b'],
    ['alice', 'a'],
    ['b', 'ben'],
    ['a', 'ben'],
    ['ben', 'alice', 'cancelled'],
    ['island', 'island'],
  ]);
  assert.deepEqual(
    memoryConnection(data, endpoints)?.nodes.map((n) => n.id),
    ['alice', 'b', 'ben'],
  );
  for (const to of ['alice', 'island', 'missing', ''])
    assert.equal(memoryConnection(data, { ...endpoints, to }), null);
});
