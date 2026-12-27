import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AttentionItem, AttentionSnapshot } from '@hi-harness/contracts';
import { desktopIdentity } from '../../host/account-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { Drawer, IconButton } from '../../ui/components.js';
import { UiSearchField } from '../../ui/ui-search-field.js';
import { UiSelect } from '../../ui/ui-select.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { type NavigationIntentGuard } from './conversation-search.js';
import {
  inboxFilters,
  inboxRows,
  resolveInboxDestination,
  type InboxClient,
  type InboxDestination,
  type InboxFilter,
} from './attention-inbox.js';
import './attention-inbox.css';

const pageSize = 25;

export function AttentionInbox({
  client,
  guard,
  onOpen,
  onClose,
}: {
  client: InboxClient;
  guard: NavigationIntentGuard;
  onOpen(item: AttentionItem, destination: InboxDestination): void;
  onClose(): void;
}) {
  const [data, setData] = useState<AttentionSnapshot>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState<'refresh' | 'open'>();
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const list = useRef<HTMLDivElement>(null);
  const [identity] = useState(desktopIdentity);
  const generation = useRef(0);
  const language = desktopLanguage();
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }),
    [language],
  );
  const rows = useMemo(
    () => inboxRows(data?.items ?? [], filter, query),
    [data, filter, query, language],
  );
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useLayoutEffect(() => {
    list.current?.scrollTo(0, 0);
    setLimit(pageSize);
  }, [filter, query]);
  useEffect(() => {
    let closed = false;
    setLoading(true);
    setError(undefined);
    void client
      .notifications()
      .then(
        (snapshot) => {
          if (!closed && identity === desktopIdentity()) setData(snapshot);
        },
        () => {
          if (!closed) setError('refresh');
        },
      )
      .finally(() => {
        if (!closed) setLoading(false);
      });
    return () => {
      closed = true;
    };
  }, [client, identity, refresh]);

  async function open(item: AttentionItem) {
    const request = ++generation.current;
    const token = guard.capture();
    const current = () =>
      request === generation.current && identity === desktopIdentity() && guard.isCurrent(token);
    setOpening(item.key);
    setError(undefined);
    try {
      const destination = await resolveInboxDestination(client, item);
      if (current()) onOpen(item, destination);
    } catch {
      if (current()) setError('open');
    } finally {
      if (request === generation.current) setOpening(undefined);
    }
  }
  const busy = loading || opening !== undefined;
  return (
    <Drawer
      placement="center"
      className="attention-inbox"
      title={t('desktop.inbox.title')}
      onClose={onClose}
      actions={
        <IconButton
          icon="refresh"
          label={t('desktop.inbox.refresh')}
          disabled={busy}
          onClick={() => setRefresh((n) => n + 1)}
        />
      }
    >
      <div className="inbox-toolbar">
        <UiSearchField
          ariaLabel={t('desktop.inbox.search')}
          placeholder={t('desktop.inbox.search')}
          value={query}
          onChange={setQuery}
          isDisabled={opening !== undefined}
          maxLength={240}
        />
        <UiSelect
          label={t('desktop.inbox.filter')}
          appearance="compact"
          value={filter}
          disabled={opening !== undefined}
          options={inboxFilters.map((value) => ({ value, label: t(`desktop.inbox.${value}`) }))}
          onChange={(value) => setFilter(value as InboxFilter)}
        />
      </div>
      <div className="inbox-summary" role="status">
        {loading
          ? t('desktop.inbox.loading')
          : opening
            ? t('desktop.inbox.opening')
            : data
              ? t('desktop.inbox.counts', {
                  running: data.runningCount,
                  queued: data.queuedCount,
                  total: rows.length,
                })
              : null}
      </div>
      {error && (
        <FeedbackToast tone="danger">
          {t(
            error === 'open'
              ? 'desktop.inbox.openError'
              : data
                ? 'desktop.inbox.stale'
                : 'desktop.inbox.loadError',
          )}
        </FeedbackToast>
      )}
      <div className="inbox-scroll" ref={list} aria-busy={busy}>
        {data && rows.length === 0 && (
          <p>
            {t(query.trim() || filter !== 'all' ? 'desktop.inbox.noMatch' : 'desktop.inbox.empty')}
          </p>
        )}
        {rows.slice(0, limit).map(({ item, group, source, summary, time }) => (
          <button
            key={item.key}
            className="inbox-row"
            data-kind={group}
            type="button"
            onClick={() => void open(item)}
            disabled={busy}
          >
            <span className="inbox-meta">
              <strong>{t(`desktop.inbox.${group}`)}</strong>
              {Number.isFinite(time) && (
                <time dateTime={item.createdAt}>{dateFormat.format(time)}</time>
              )}
            </span>
            <bdi className="inbox-source">{source}</bdi>
            <bdi className="inbox-preview">{summary}</bdi>
          </button>
        ))}
        {rows.length > limit && (
          <button className="pill" type="button" onClick={() => setLimit((n) => n + pageSize)}>
            {t('desktop.inbox.more')}
          </button>
        )}
      </div>
    </Drawer>
  );
}
