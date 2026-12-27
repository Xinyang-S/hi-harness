import type { MemoryGraphEdge, MemoryGraphNode, MemoryGraphResult } from '@hi-harness/contracts';
import { t } from '../../i18n/locale.js';

export function ConnectionPath({
  graph,
  typeName,
  relation,
  inspect,
  showEvidence,
}: {
  graph: MemoryGraphResult;
  typeName(node: MemoryGraphNode): string;
  relation(edge: MemoryGraphEdge): string;
  inspect(id: string): void;
  showEvidence(step: number): void;
}) {
  return (
    <ol className="memory-connection-path" aria-label={t('desktop.graph.trace')}>
      {graph.nodes.map((node, i) => {
        const edge = graph.edges[i];
        const next = graph.nodes[i + 1];
        const forward = edge?.from === node.id;
        return (
          <li key={node.id}>
            <button
              className={'memory-connection-node ' + node.type.toLowerCase()}
              type="button"
              onClick={() => inspect(node.id)}
            >
              <span aria-hidden="true" />
              <strong>{node.name}</strong>
              <small>{typeName(node)}</small>
            </button>
            {edge && next && (
              <button
                className="memory-connection-link"
                type="button"
                onClick={() => showEvidence(i)}
                aria-label={t('desktop.graph.showStep', {
                  step: i + 1,
                  subject: forward ? node.name : next.name,
                  relation: relation(edge),
                  object: forward ? next.name : node.name,
                })}
              >
                <svg
                  width="16"
                  height="48"
                  viewBox="0 0 16 48"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d={forward ? 'M8 2V46M2 40L8 46L14 40' : 'M8 46V2M2 8L8 2L14 8'} />
                </svg>
                <span>
                  {t('desktop.graph.traceStep', { step: i + 1 })} · {relation(edge)}
                  {graph.facts[i]?.status === 'proposed' && ' · ' + t('desktop.graph.unconfirmed')}
                </span>
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
