import type { MemoryGraphEdge, MemoryGraphResult } from '@hi-harness/contracts';

export type Endpoints = { from: string; to: string; includeProposals: boolean };

/**
 * Find one shortest path in the displayed facts. We can walk an edge backwards
 * to find a shared project, but its subject and object must stay in source order.
 */
export function memoryConnection(
  graph: MemoryGraphResult,
  { from, to, includeProposals }: Endpoints,
): MemoryGraphResult | null {
  if (!graph.enabled || !from || !to || from === to) return null;
  const entities = new Map(
    graph.nodes.filter((node) => node.type !== 'FACT').map((node) => [node.id, node]),
  );
  if (!entities.has(from) || !entities.has(to)) return null;
  const facts = new Map(graph.facts.map((fact) => [fact.factId, fact]));
  const adjacent = new Map<string, MemoryGraphEdge[]>();
  for (const edge of graph.edges) {
    if (edge.predicate === 'mentions' || !entities.has(edge.from) || !entities.has(edge.to))
      continue;
    const fact = facts.get(edge.factId);
    if (
      !fact ||
      fact.predicate !== edge.predicate ||
      fact.polarity !== 'affirmed' ||
      (fact.status !== 'current' && !(includeProposals && fact.status === 'proposed'))
    )
      continue;
    for (const endpoint of [edge.from, edge.to]) {
      const list = adjacent.get(endpoint) ?? [];
      list.push(edge);
      adjacent.set(endpoint, list);
    }
  }
  const previous = new Map<string, { id: string; edge: MemoryGraphEdge }>();
  const queue = [from];
  for (let i = 0; i < queue.length && !previous.has(to); i++) {
    const id = queue[i]!;
    for (const edge of adjacent.get(id) ?? []) {
      const neighbor = edge.from === id ? edge.to : edge.from;
      if (neighbor === from || previous.has(neighbor)) continue;
      previous.set(neighbor, { id, edge });
      queue.push(neighbor);
    }
  }
  if (!previous.has(to)) return null;
  const edges: MemoryGraphEdge[] = [];
  const ids = [to];
  for (let current = to; current !== from; ) {
    const step = previous.get(current)!;
    edges.push(step.edge);
    ids.push(step.id);
    current = step.id;
  }
  edges.reverse();
  const included = new Set(edges.map((edge) => edge.factId));
  return {
    enabled: true,
    hasMore: graph.hasMore,
    edges,
    facts: edges.map((edge) => facts.get(edge.factId)!),
    nodes: ids.reverse().map((id) => {
      const node = entities.get(id)!;
      return { ...node, factIds: node.factIds.filter((value) => included.has(value)) };
    }),
  };
}
