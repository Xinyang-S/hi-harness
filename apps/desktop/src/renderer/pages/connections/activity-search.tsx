import { useMemo, useRef, useState } from 'react';
import { Input } from '@heroui/react/input';
import type {
  ChannelConnectionView,
  EventRecord,
  EventSearchQuery,
  Page,
} from '@hi-harness/contracts';
import { ingestionClient } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { DateInput } from '../../ui/date-input.js';
import { UiSelect } from '../../ui/ui-select.js';
import { LoadingLabel } from '../../ui/loading.js';
import {
  activityQuery,
  activitySources,
  initialFilters,
  mergeActivityItems,
  type ActivityFilters,
} from './activity-query.js';
import './activity-search.css';

type Search = {
  query: EventSearchQuery;
  phase: 'pending' | 'ready' | 'error';
  page: Page<EventRecord>;
};

export function useActivitySearch() {
  const [result, setResult] = useState<Search>();
  async function load(query: EventSearchQuery, page: Page<EventRecord> = { items: [] }) {
    const pending: Search = { phase: 'pending', query, page };
    setResult(pending);
    try {
      const next = await ingestionClient.searchEvents({
        ...query,
        ...(page.nextCursor && { cursor: page.nextCursor }),
      });
      // Polling, editing the filters and reissuing the same search must never
      // append a late response to a newer result set or the live timeline.
      const combined = {
        ...next,
        items: mergeActivityItems(page.items, next.items),
      };
      setResult((current) =>
        current === pending ? { phase: 'ready', query, page: combined } : current,
      );
    } catch {
      setResult((current) => (current === pending ? { ...pending, phase: 'error' } : current));
    }
  }
  return {
    result,
    load,
    reset: () => setResult(undefined),
    update: (detail: EventRecord) =>
      setResult((current) => {
        if (
          !current ||
          current.phase === 'pending' ||
          !current.page.items.some((item) => item.eventId === detail.eventId)
        )
          return current;
        const items = mergeActivityItems(current.page.items, [], [detail]);
        return { ...current, page: { ...current.page, items } };
      }),
  };
}

type SearchProps = { search: ReturnType<typeof useActivitySearch> };

export function ActivitySearch({
  search,
  records,
  catalog,
}: SearchProps & {
  records: readonly EventRecord[];
  catalog: readonly ChannelConnectionView[];
}) {
  const input = useRef<HTMLInputElement>(null);
  const [filters, setFilters] = useState(initialFilters);
  const [expanded, setExpanded] = useState(false);
  const sources = useMemo(() => activitySources(catalog, records), [catalog, records]);
  const query = activityQuery(filters);
  const { result } = search;
  const filtered = filters.source !== 'all' || !!filters.from || !!filters.to;
  const invalidRange = !!filters.from && !!filters.to && filters.from > filters.to;
  function change(next: Partial<ActivityFilters>) {
    setFilters((current) => ({ ...current, ...next }));
    search.reset();
  }
  return (
    <form
      className="activity-search"
      role="search"
      aria-label={t('activity.search.label')}
      onSubmit={(event) => {
        event.preventDefault();
        if (query && result?.phase !== 'pending') void search.load(query);
      }}
    >
      <div className="activity-search-row">
        <Input
          type="search"
          ref={input}
          variant="secondary"
          aria-label={t('activity.search.label')}
          placeholder={t('activity.search.label')}
          autoComplete="off"
          maxLength={1000}
          value={filters.text}
          onChange={(event) => change({ text: event.currentTarget.value })}
        />
        <button
          type="button"
          className="pill"
          aria-expanded={expanded}
          onClick={(event) => {
            if (!expanded || (!invalidRange && event.currentTarget.form?.reportValidity()))
              setExpanded(!expanded);
          }}
        >
          {filtered ? t('activity.search.applied') : t('activity.search.filters')}
        </button>
        <button
          type="submit"
          className="pill primary"
          disabled={!query || result?.phase === 'pending'}
        >
          {t('activity.search.submit')}
        </button>
        {(filters.text || filtered || result || expanded) && (
          <button
            type="button"
            className="pill"
            onClick={() => {
              change(initialFilters);
              setExpanded(false);
              input.current?.focus();
            }}
          >
            {t('activity.search.clear')}
          </button>
        )}
      </div>
      {expanded && (
        <div className="activity-search-filters">
          <UiSelect
            label={t('activity.search.source')}
            value={filters.source}
            options={[{ value: 'all', label: t('activity.search.allSources') }, ...sources]}
            onChange={(source) => change({ source })}
          />
          <label>
            {t('activity.search.from')}
            <DateInput
              aria-label={t('activity.search.from')}
              value={filters.from}
              onValueChange={(from) => change({ from })}
            />
          </label>
          <label>
            {t('activity.search.to')}
            <DateInput
              aria-label={t('activity.search.to')}
              value={filters.to}
              onValueChange={(to) => change({ to })}
            />
          </label>
        </div>
      )}
      {invalidRange && <p role="alert">{t('activity.search.invalid')}</p>}
      {result?.phase === 'ready' && (
        <p role="status">
          {result.page.items.length
            ? t('activity.search.count', { count: result.page.items.length })
            : t('activity.search.empty')}
        </p>
      )}
    </form>
  );
}

export function ActivitySearchMore({ search }: SearchProps) {
  const { result } = search;
  if (!result) return null;
  if (result.phase === 'pending') return <LoadingLabel>{t('desktop.action.loading')}</LoadingLabel>;
  const error = result.phase === 'error';
  if (!error && !result.page.nextCursor) return null;
  return (
    <div className="activity-search-more">
      {error && <p role="alert">{t('activity.search.error')}</p>}
      <button
        type="button"
        className="pill"
        onClick={() => void search.load(result.query, result.page)}
      >
        {error ? t('activity.search.retry') : t('activity.search.more')}
      </button>
    </div>
  );
}
