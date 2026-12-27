import { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox } from '@heroui/react/checkbox';
import type { SessionReferenceSource } from '@hi-harness/contracts';
import { desktopIdentity } from '../../../host/account-client.js';
import { desktopLanguage, t } from '../../../i18n/locale.js';
import { Drawer } from '../../../ui/components.js';
import { DateInput } from '../../../ui/date-input.js';
import { FeedbackToast } from '../../../ui/result-toast.js';
import { UiSearchField } from '../../../ui/ui-search-field.js';
import { referenceDisplayTitle } from '../messages/message-references.js';
import type { ReadSessions } from './session-reference-pages.js';
import {
  timelineSourceLimit,
  timelineSourceNames,
  timelinePage,
  timelineEntries,
  timelineProject,
  filterTimeline,
  type TimelinePage,
} from './reference-timeline-data.js';
import './reference-timeline.css';

export function ReferenceTimeline({
  sources,
  initialQuery,
  readSessions,
  limit,
  busy,
  error,
  onBack,
  onClose,
  onInsert,
}: {
  sources: SessionReferenceSource[];
  initialQuery: string;
  readSessions: ReadSessions;
  limit: number;
  busy: boolean;
  error: string;
  onBack(): void;
  onClose(): void;
  onInsert(values: { sourceId: string; id: string }[]): void;
}) {
  const [owner] = useState(desktopIdentity);
  const [query, setQuery] = useState(initialQuery);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [pages, setPages] = useState<TimelinePage[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const requests = useRef(new Map<string, symbol>());
  const [selected, setSelected] = useState<string[]>([]);
  const [shown, setShown] = useState(40);
  const names = timelineSourceNames(sources);
  const entries = useMemo(() => timelineEntries(pages), [pages]);
  const chosen = selected.flatMap((key) => entries.filter((entry) => entry.key === key));
  const matches = filterTimeline(entries, query, start, end);
  const invalid = start && end && start > end;
  const count = new Set([...pending, ...pages.map((page) => page.source.id)]).size;
  const more = pages.filter((page) => page.state === 'more' || page.state === 'failed');
  useEffect(() => {
    const clear = () => {
      requests.current.clear();
      setPages([]);
      setSelected([]);
      setPending([]);
      onClose();
    };
    window.addEventListener('hh-identity-changed', clear);
    return () => window.removeEventListener('hh-identity-changed', clear);
  }, [onClose]);
  useEffect(() => () => requests.current.clear(), []);
  function discard(sourceId: string) {
    setSelected((keys) =>
      keys.filter(
        (key) => !entries.some((entry) => entry.key === key && entry.source.id === sourceId),
      ),
    );
  }
  async function load(source: SessionReferenceSource, previous?: TimelinePage) {
    const active = requests.current;
    if (active.has(source.id) || busy || desktopIdentity() !== owner) return;
    const ticket = Symbol();
    active.set(source.id, ticket);
    setPending((ids) => [...ids, source.id]);
    const result = await timelinePage(source, readSessions, previous);
    if (active.get(source.id) !== ticket || desktopIdentity() !== owner) return;
    active.delete(source.id);
    if (result.state === 'failed') discard(source.id);
    setPending((ids) => ids.filter((id) => id !== source.id));
    setPages((current) => [...current.filter((page) => page.source.id !== source.id), result]);
  }

  const loading = pending.length > 0;
  const add = () => {
    if (busy || loading || desktopIdentity() !== owner || !chosen.length || chosen.length > limit)
      return;
    onInsert(chosen.map(({ source, item }) => ({ sourceId: source.id, id: item.id })));
  };
  return (
    <Drawer
      title={t('desktop.timeline.title')}
      className="reference-library reference-timeline"
      onClose={onClose}
    >
      <div className="timeline-body">
        <p>{t('desktop.timeline.intro', { count: timelineSourceLimit })}</p>
        <div
          className="reference-library-tabs"
          role="group"
          aria-label={t('desktop.referenceLibrary.sources')}
        >
          {sources.map((source) => {
            const page = pages.find((row) => row.source.id === source.id);
            const fetching = pending.includes(source.id);
            return (
              <button
                type="button"
                key={source.id}
                aria-pressed={Boolean(page || fetching)}
                disabled={busy || (!fetching && !page && count >= timelineSourceLimit)}
                onClick={() => {
                  if (!page && !fetching) {
                    void load(source);
                    return;
                  }
                  requests.current.delete(source.id);
                  setPending((ids) => ids.filter((id) => id !== source.id));
                  discard(source.id);
                  setPages((current) => current.filter((row) => row.source.id !== source.id));
                }}
              >
                {names.get(source.id)}
                {fetching
                  ? '…'
                  : page && (
                      <small>
                        {page.state === 'failed'
                          ? t('desktop.timeline.failed')
                          : page.rows.length + (page.state === 'complete' ? '' : '+')}
                      </small>
                    )}
              </button>
            );
          })}
        </div>
        <UiSearchField
          className="reference-library-search"
          ariaLabel={t('desktop.timeline.search')}
          placeholder={t('desktop.timeline.search')}
          value={query}
          maxLength={200}
          isDisabled={busy}
          onChange={(value) => {
            setQuery(value);
            setShown(40);
          }}
        />
        <div className="timeline-date-fields">
          <div>
            {t('desktop.timeline.from')}
            <DateInput
              value={start}
              disabled={busy}
              aria-label={t('desktop.timeline.from')}
              onValueChange={(value) => {
                setStart(value);
                setShown(40);
              }}
            />
          </div>
          <div>
            {t('desktop.timeline.to')}
            <DateInput
              value={end}
              disabled={busy}
              aria-label={t('desktop.timeline.to')}
              onValueChange={(value) => {
                setEnd(value);
                setShown(40);
              }}
            />
          </div>
        </div>
        {count > 0 && (
          <>
            <p role="status">
              {invalid
                ? t('desktop.timeline.invalid')
                : t('desktop.timeline.count', { count: matches.length, total: entries.length })}
              {loading && ' · ' + t('desktop.referenceLibrary.loading')}
            </p>
            {pages.some((page) => page.state === 'limited') && (
              <p>{t('desktop.timeline.limited')}</p>
            )}
            {pages.some((page) => page.state === 'failed') && (
              <p>{t('desktop.timeline.partial')}</p>
            )}
            {more.length > 0 && (
              <button
                className="reference-library-more"
                type="button"
                disabled={loading || busy}
                onClick={() => {
                  for (const page of more) void load(page.source, page);
                }}
              >
                {t(
                  more.some((page) => page.state === 'more')
                    ? 'desktop.timeline.more'
                    : 'desktop.timeline.retry',
                )}
              </button>
            )}
          </>
        )}
        {matches.slice(0, shown).map(({ key, item, source, at, day }, i) => {
          const title = referenceDisplayTitle(item.title);
          const checked = selected.includes(key);
          const detail = [names.get(source.id), timelineProject(item)].filter(Boolean).join(' · ');
          return (
            <div key={key}>
              {matches[i - 1]?.day !== day && (
                <h3 className="reference-library-project">
                  {day || t('desktop.timeline.undated')}
                </h3>
              )}
              <Checkbox
                aria-label={[title, detail, day].join(' · ')}
                isSelected={checked}
                isDisabled={busy || (!checked && chosen.length >= limit)}
                onChange={() =>
                  setSelected((keys) =>
                    keys.includes(key) ? keys.filter((value) => value !== key) : [...keys, key],
                  )
                }
              >
                <Checkbox.Content className="reference-library-row">
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <span className="reference-library-row-title" data-ui-tooltip={title}>
                    {title}
                    <small data-ui-tooltip={detail}>{detail}</small>
                  </span>
                  {day && (
                    <time dateTime={item.updatedAt}>
                      {new Date(at).toLocaleTimeString(desktopLanguage(), {
                        hour: '2-digit',
                        minute: '2-digit',
                        hourCycle: 'h23',
                      })}
                    </time>
                  )}
                </Checkbox.Content>
              </Checkbox>
            </div>
          );
        })}
        {matches.length > shown && (
          <button
            type="button"
            className="reference-library-more"
            onClick={() => setShown(shown + 40)}
          >
            {t('desktop.timeline.show')}
          </button>
        )}
      </div>
      {chosen.length > 0 && (
        <div className="timeline-chosen">
          {chosen.map(({ key, item, source }) => {
            const title = names.get(source.id) + ' · ' + referenceDisplayTitle(item.title);
            return (
              <button
                key={key}
                type="button"
                disabled={busy}
                data-ui-tooltip={title}
                aria-label={t('desktop.timeline.remove', { title })}
                onClick={() => setSelected((keys) => keys.filter((value) => value !== key))}
              >
                × {title}
              </button>
            );
          })}
        </div>
      )}
      {error && <FeedbackToast tone="danger">{error}</FeedbackToast>}
      <footer className="reference-library-footer">
        <button type="button" disabled={busy} onClick={onBack}>
          {t(chosen.length ? 'desktop.timeline.discard' : 'desktop.timeline.back')}
        </button>
        <span>
          {chosen.length}/{limit}
        </span>
        <button
          type="button"
          className="pill"
          disabled={busy || loading || !chosen.length || chosen.length > limit}
          onClick={add}
        >
          {t(busy ? 'desktop.referenceLibrary.loading' : 'desktop.referenceLibrary.addToMessage')}
        </button>
      </footer>
    </Drawer>
  );
}
