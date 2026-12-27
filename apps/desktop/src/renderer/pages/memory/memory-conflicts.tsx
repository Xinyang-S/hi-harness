import { useEffect, useRef, useState } from 'react';
import type { MemoryConflict, MemoryConflictResult, MemoryDocument } from '@hi-harness/contracts';
import type { memoryClient } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import {
  readConflictEvidence,
  surroundingText,
  type ConflictEvidence,
} from './conflict-evidence.js';
import './memory-conflicts.css';

interface ReviewProps {
  document: MemoryDocument;
  client: Pick<typeof memoryClient, 'get' | 'conflicts'>;
}

function Passage({ evidence }: { evidence: ConflictEvidence['left'] }) {
  const { fact, source } = evidence;
  const [expanded, setExpanded] = useState(false);
  return (
    <article>
      <div className="conflict-source">
        {source.title || source.source.kind}
        {t('desktop.graph.version')} {source.revision}
      </div>
      <strong>
        {fact.polarity === 'affirmed'
          ? t('desktop.conflicts.affirmed')
          : t('desktop.graph.negated')}
      </strong>
      {fact.status === 'unknown' && <span> · {t('desktop.graph.unknown')}</span>}
      <p>{fact.statement}</p>
      {fact.condition && (
        <p>
          {t('desktop.graph.condition')} {fact.condition}
        </p>
      )}
      {fact.time && (
        <p>
          {t('desktop.graph.time')} {fact.time.literal}
        </p>
      )}
      {fact.mentionedAt && (
        <p>
          {t('desktop.graph.mentionedAt')} {fact.mentionedAt.slice(0, 10)}
        </p>
      )}
      {fact.quotes.map(({ start, end, text }, index) => {
        const context = expanded ? surroundingText(source.content, start, end) : undefined;
        return (
          <blockquote key={index}>
            {context ? (
              <>
                {context.before}
                <mark>{text}</mark>
                {context.after}
              </>
            ) : (
              text
            )}
          </blockquote>
        );
      })}
      {fact.quotes.some((q) => q.start > 0 || q.end < source.content.length) && (
        <button
          type="button"
          className="memory-source"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t('desktop.conflicts.less') : t('desktop.conflicts.context')}
        </button>
      )}
    </article>
  );
}

function ComparePassages({ document, client, pair }: ReviewProps & { pair: MemoryConflict }) {
  const [result, setResult] = useState<ConflictEvidence | 'changed' | 'error'>();
  useEffect(() => {
    let active = true;
    void readConflictEvidence(document, pair, client.get).then(
      (evidence) => {
        if (active) setResult(evidence ?? 'changed');
      },
      () => {
        if (active) setResult('error');
      },
    );
    return () => {
      active = false;
    };
  }, [client, document, pair]);

  if (!result) return <LoadingLabel>{t('desktop.graph.loadingSource')}</LoadingLabel>;
  if (result === 'changed') return <p role="status">{t('desktop.conflicts.changed')}</p>;
  if (result === 'error') return <p role="alert">{t('desktop.conflicts.sourceError')}</p>;
  return (
    <div className="conflict-passages">
      <Passage evidence={result.left} />
      <Passage evidence={result.right} />
    </div>
  );
}

function Results({ client, document, result }: ReviewProps & { result: MemoryConflictResult }) {
  const [index, setIndex] = useState(0);
  if (result.memoryId !== document.memoryId || result.revision !== document.revision)
    return <p role="status">{t('desktop.conflicts.stale')}</p>;
  if (result.state === 'disabled') return <p role="status">{t('desktop.graph.disabledNotice')}</p>;
  if (result.state === 'pending') return <p role="status">{t('desktop.conflicts.pending')}</p>;
  if (result.state === 'failed') return <p role="alert">{t('desktop.conflicts.failed')}</p>;
  const pair = result.conflicts[index];
  return (
    <>
      {!result.complete && <p role="status">{t('desktop.conflicts.partial')}</p>}
      {!pair ? (
        <p role="status">{t('desktop.conflicts.empty')}</p>
      ) : (
        <>
          <p>{t('desktop.conflicts.explain')}</p>
          <div className="conflict-controls">
            <strong aria-live="polite">
              {t('desktop.conflicts.position', {
                current: index + 1,
                count: result.conflicts.length,
              })}
            </strong>
            {result.conflicts.length > 1 && (
              <>
                <button
                  type="button"
                  className="button button--sm button--secondary"
                  disabled={index === 0}
                  onClick={() => setIndex(index - 1)}
                >
                  {t('desktop.memory.previous')}
                </button>
                <button
                  type="button"
                  className="button button--sm button--secondary"
                  disabled={index + 1 === result.conflicts.length}
                  onClick={() => setIndex(index + 1)}
                >
                  {t('desktop.memory.next')}
                </button>
              </>
            )}
          </div>
          <ComparePassages key={index} pair={pair} client={client} document={document} />
        </>
      )}
    </>
  );
}

export function MemoryConflicts({ document, client }: ReviewProps) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    // The source is below the graph. Reveal new evidence while the reader is
    // using this comparison, without following them if they move elsewhere.
    const section = panel.current;
    if (!section) return;
    section.scrollIntoView({ block: 'nearest' });
    const observer = new ResizeObserver(() => {
      if (section.contains(section.ownerDocument.activeElement))
        section.scrollIntoView({ block: 'nearest' });
    });
    observer.observe(section);
    return () => observer.disconnect();
  }, []);
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<MemoryConflictResult | 'error'>();
  useEffect(() => {
    if (!request) return;
    let active = true;
    void client.conflicts(document.memoryId).then(
      (value) => {
        if (active) setResult(value);
      },
      () => {
        if (active) setResult('error');
      },
    );
    return () => {
      active = false;
    };
  }, [request, client, document]);

  function check(next: number) {
    setResult(undefined);
    setRequest(next);
  }
  return (
    <section ref={panel} className="memory-conflicts" aria-label={t('desktop.conflicts.check')}>
      <div className="conflict-controls">
        <button
          type="button"
          className="button button--sm button--secondary"
          aria-expanded={!!request}
          onClick={() => check(request ? 0 : 1)}
        >
          {request ? t('desktop.conflicts.close') : t('desktop.conflicts.check')}
        </button>
        {request > 0 && result && (
          <button type="button" className="memory-source" onClick={() => check(request + 1)}>
            {t('desktop.graph.refresh')}
          </button>
        )}
      </div>
      {request > 0 &&
        (!result ? (
          <LoadingLabel>{t('desktop.graph.loading')}</LoadingLabel>
        ) : result === 'error' ? (
          <p role="alert">{t('desktop.conflicts.error')}</p>
        ) : (
          <Results result={result} document={document} client={client} />
        ))}
    </section>
  );
}
