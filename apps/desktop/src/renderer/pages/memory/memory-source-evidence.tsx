import { useMemo, useRef, useState } from 'react';
import { ingestionClient } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { UiSelect } from '../../ui/ui-select.js';
import {
  eventFields,
  linkedEventId,
  maxMatches,
  quoteExcerpt,
  quoteMatches,
  type EventFields,
  type MemorySource,
} from './event-evidence.js';
import './event-evidence.css';

function QuoteLocator({ fields, quotes }: { fields: EventFields; quotes: string[] }) {
  const [selected, select] = useState(0);
  const [index, move] = useState(0);
  const quote = quotes[selected] ?? '';
  const { matches, limited } = useMemo(() => quoteMatches(fields, quote), [fields, quote]);
  const match = matches[index];
  const passage = match && quoteExcerpt(fields, match);
  return (
    <>
      {quotes.length > 1 && (
        <UiSelect
          label={t('memory.event.quote')}
          value={String(selected)}
          options={quotes.map((text, i) => ({
            value: String(i),
            label:
              String(i + 1) +
              ' · ' +
              (text.length > 80 ? text.slice(0, 80).replace(/[\uD800-\uDBFF]$/u, '') + '…' : text),
          }))}
          onChange={(id) => {
            select(Number(id));
            move(0);
          }}
        />
      )}
      {match && passage ? (
        <>
          <div className="memory-event-controls">
            <strong>
              {match.field === 'body' ? t('memory.event.body') : t('memory.event.context')}
            </strong>
            <span role="status">
              {t('memory.event.match', { index: index + 1, count: matches.length })}
            </span>
            {matches.length > 1 && (
              <>
                <button
                  type="button"
                  className="pill"
                  disabled={!index}
                  onClick={() => move(index - 1)}
                >
                  {t('memory.event.previous')}
                </button>
                <button
                  type="button"
                  className="pill"
                  disabled={index === matches.length - 1}
                  onClick={() => move(index + 1)}
                >
                  {t('memory.event.next')}
                </button>
              </>
            )}
          </div>
          {limited && (
            <p className="memory-detail-meta">{t('memory.event.limit', { count: maxMatches })}</p>
          )}
          <p className="memory-source-text">
            {passage.before}
            <mark>{passage.quote}</mark>
            {passage.after}
          </p>
          <p className="memory-detail-meta">{t('memory.event.scope')}</p>
        </>
      ) : (
        <p role="status">{t('memory.event.absent')}</p>
      )}
    </>
  );
}

type Check = 'loading' | 'unavailable' | 'changed' | EventFields;

export function MemorySourceEvidence({
  source,
  quotes,
}: {
  source: MemorySource;
  quotes: string[];
}) {
  const [check, setCheck] = useState<Check>();
  const request = useRef(0);
  const id = linkedEventId(source);
  const saved = (
    <>
      <span className="memory-source-text">{source.text}</span>
      {quotes.map((quote, index) => (
        <blockquote key={index}>{quote}</blockquote>
      ))}
    </>
  );
  if (!id || !quotes.length)
    return (
      <>
        <span className="pill">{source.origin ?? source.role}</span> {saved}
      </>
    );

  async function inspect() {
    if (!id) return;
    const version = ++request.current;
    setCheck('loading');
    try {
      const result = await ingestionClient.event(id);
      if (version === request.current) setCheck(eventFields(source, result) ?? 'changed');
    } catch {
      if (version === request.current) setCheck('unavailable');
    }
  }

  return (
    <div className="memory-event-check">
      <time className="memory-detail-meta" dateTime={source.receivedAt}>
        {t('memory.event.received', {
          time: source.receivedAt.replace('T', ' ').replace(/(?:\.\d+)?Z$/u, ' UTC'),
        })}
      </time>
      <div className="memory-event-controls">
        <button
          type="button"
          className="pill"
          aria-expanded={!!check}
          onClick={() => {
            if (!check) return void inspect();
            request.current++;
            setCheck(undefined);
          }}
        >
          {check ? t('memory.event.close') : t('memory.event.inspect')}
        </button>
        {check && (
          <button
            type="button"
            className="pill"
            disabled={check === 'loading'}
            onClick={() => void inspect()}
          >
            {t('memory.event.refresh')}
          </button>
        )}
      </div>
      {check === 'loading' && (
        <p role="status">
          <LoadingLabel>{t('memory.event.loading')}</LoadingLabel>
        </p>
      )}
      {check === 'unavailable' && <p role="status">{t('memory.event.unavailable')}</p>}
      {check === 'changed' && <p role="status">{t('memory.event.changed')}</p>}
      {typeof check === 'object' && <QuoteLocator fields={check} quotes={quotes} />}
      <details>
        <summary>{t('memory.event.saved')}</summary>
        {saved}
      </details>
    </div>
  );
}
