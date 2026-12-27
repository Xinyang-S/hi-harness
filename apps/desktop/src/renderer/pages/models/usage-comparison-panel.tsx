import { Button } from '@heroui/react/button';
import { ToggleButton } from '@heroui/react/toggle-button';
import { ToggleButtonGroup } from '@heroui/react/toggle-button-group';
import type { ModelUsageQuery, ModelUsageReport, ModelUsageScenario } from '@hi-harness/contracts';
import { useEffect, useMemo, useState } from 'react';
import { desktopLanguage, modelUsageGroupTitle, t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { UiSearchField } from '../../ui/ui-search-field.js';
import { UiSelect } from '../../ui/ui-select.js';
import { UiSwitch } from '../../ui/ui-switch.js';
import {
  compareTotals,
  dimensions,
  metrics,
  periodIsOpen,
  previousUsageQuery,
  usageChanges,
  type Dimension,
  type Metric,
} from './usage-comparison.js';
import './usage-comparison.css';

type Labels = Record<ModelUsageScenario, string>;
type Change = ReturnType<typeof compareTotals>;
type Load = (query: ModelUsageQuery) => Promise<ModelUsageReport>;
type View = { open: boolean; dimension: Dimension; metric: Metric };
type ViewProps = { view: View; onChange(view: View): void };
export const initialComparison: View = {
  open: false,
  dimension: 'scenario',
  metric: 'totalTokens',
};
const pageSize = 6;

const dates = (query: ModelUsageQuery) =>
  query.startDate === query.endDate ? query.startDate : query.startDate + ' – ' + query.endDate;

export function UsageComparison({
  current,
  view,
  onChange,
  labels,
  load,
}: {
  current: ModelUsageReport;
  labels: Labels;
  load: Load;
} & ViewProps) {
  const { open } = view;
  const prior = useMemo(() => previousUsageQuery(current.query), [current.query]);
  const [previous, setPrevious] = useState<ModelUsageReport>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || !prior || previous) return;
    let stale = false;
    setFailed(false);
    void load(prior).then(
      (result) => !stale && setPrevious(result),
      () => !stale && setFailed(true),
    );
    return () => {
      stale = true;
    };
  }, [load, open, prior, previous, retry]);
  if (!prior) return null;
  return (
    <section className="usage-comparison" aria-label={t('settings.usageCompare.title')}>
      <UiSwitch size="sm" checked={open} onClick={() => onChange({ ...view, open: !open })}>
        {t('settings.usageCompare.title')}
      </UiSwitch>
      {open && (
        <>
          <p className="usage-note">
            {t('settings.usageCompare.periods', {
              now: dates(current.query),
              before: dates(prior),
            })}
          </p>
          {periodIsOpen(current.query) && (
            <p className="usage-note">{t('settings.usageCompare.open')}</p>
          )}
          {previous ? (
            <UsageChanges
              current={current}
              previous={previous}
              labels={labels}
              view={view}
              onChange={onChange}
            />
          ) : failed ? (
            <FeedbackToast
              tone="danger"
              timeout={0}
              action={{
                children: t('settings.modelUsage.retry'),
                onPress: () => setRetry((value) => value + 1),
              }}
            >
              {t('settings.usageCompare.failed')}
            </FeedbackToast>
          ) : (
            <p role="status">
              <LoadingLabel>{t('settings.modelUsage.loadingModelUsage')}</LoadingLabel>
            </p>
          )}
        </>
      )}
    </section>
  );
}

function UsageChanges({
  view,
  onChange,
  current,
  previous,
  labels,
}: {
  current: ModelUsageReport;
  previous: ModelUsageReport;
  labels: Labels;
} & ViewProps) {
  const { dimension, metric } = view;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const changes = useMemo(
    () => usageChanges(current, previous, dimension, metric),
    [current, previous, dimension, metric],
  );
  const total = compareTotals(current.totals, previous.totals, metric);
  // The overview already presents the empty state when the selected period has no records.
  if (!total.current && !total.previous) return null;
  const grouping = {
    scenario: t('settings.usageCompare.purpose'),
    model: t('settings.modelUsage.byModel'),
    session: t('settings.modelUsage.bySession'),
  };
  const fields = {
    totalTokens: t('settings.modelUsage.totalTokens'),
    inputTokens: t('settings.modelUsage.inputTokens'),
    outputTokens: t('settings.modelUsage.outputTokens'),
    calls: t('settings.usageCompare.records'),
  };
  const needle = query.trim().toLowerCase();
  const rows = changes
    .map((change) => {
      const group = change.group;
      const purpose = labels[group.scenario];
      const title =
        dimension === 'model'
          ? (group.model ?? t('settings.modelUsage.modelUnavailable'))
          : dimension === 'session'
            ? modelUsageGroupTitle(group) || purpose
            : purpose;
      const subtitle =
        dimension === 'model'
          ? group.provider
          : dimension === 'session' && purpose !== title
            ? purpose
            : null;
      return { change, title, subtitle };
    })
    .filter(({ title, subtitle }) =>
      (title + ' ' + (subtitle ?? '')).toLowerCase().includes(needle),
    );
  const maximum = rows.reduce(
    (max, { change }) =>
      Math.max(
        max,
        change.current?.partial ? 0 : (change.current?.value ?? 0),
        change.previous?.partial ? 0 : (change.previous?.value ?? 0),
      ),
    0,
  );
  const offset = page * pageSize;
  return (
    <>
      <div className="usage-section-heading usage-compare-toolbar">
        <ToggleButtonGroup
          className="usage-segment"
          aria-label={t('settings.usageCompare.dimension')}
          size="sm"
          isDetached
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[dimension]}
          onSelectionChange={(keys) => {
            const next = dimensions.find((item) => keys.has(item));
            if (next) {
              onChange({ ...view, dimension: next });
              setQuery('');
              setPage(0);
            }
          }}
        >
          {dimensions.map((item) => (
            <ToggleButton key={item} id={item}>
              {grouping[item]}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <UiSelect
          appearance="compact"
          label={t('settings.usageCompare.metric')}
          value={metric}
          options={metrics.map((value) => ({ value, label: fields[value] }))}
          onChange={(value) => {
            const next = metrics.find((item) => item === value);
            if (next) {
              onChange({ ...view, metric: next });
              setPage(0);
            }
          }}
        />
      </div>
      {dimension !== 'scenario' && (
        <UiSearchField
          value={query}
          onChange={(value) => {
            setPage(0);
            setQuery(value);
          }}
          ariaLabel={t('settings.modelUsage.searchSessionsOrModels')}
          placeholder={t('settings.modelUsage.searchSessionsOrModels')}
        />
      )}
      <div className="usage-compare-scroll" tabIndex={0} role="region" aria-label={fields[metric]}>
        <table aria-label={grouping[dimension] + ' · ' + fields[metric]}>
          <thead>
            <tr>
              <th scope="col">{fields[metric]}</th>
              <th scope="col">{t('settings.usageCompare.current')}</th>
              <th scope="col">{t('settings.usageCompare.before')}</th>
              <th scope="col">{t('settings.usageCompare.change')}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="usage-compare-total">
              <th scope="row">{t('settings.usageCompare.all')}</th>
              <Values change={total} maximum={0} />
            </tr>
            {rows.slice(offset, offset + pageSize).map(({ change, title, subtitle }) => (
              <tr key={change.key}>
                <th scope="row">
                  {title}
                  {subtitle && <small>{subtitle}</small>}
                </th>
                <Values change={change} maximum={maximum} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <p role="status" className="usage-note">
          {t('settings.modelUsage.noUsageRecordsMatchThese')}
        </p>
      )}
      {rows.length > pageSize && (
        <div className="usage-section-heading usage-compare-toolbar">
          <Button
            size="sm"
            variant="secondary"
            isDisabled={!page}
            onPress={() => setPage(page - 1)}
          >
            {t('settings.usageCompare.previous')}
          </Button>
          <small role="status">
            {t('settings.usageCompare.status', {
              start: offset + 1,
              end: Math.min(offset + pageSize, rows.length),
              count: rows.length,
            })}
          </small>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={offset + pageSize >= rows.length}
            onPress={() => setPage(page + 1)}
          >
            {t('settings.usageCompare.next')}
          </Button>
        </div>
      )}
      <p className="usage-note">{t('settings.usageCompare.notice')}</p>
    </>
  );
}

function Values({ change, maximum }: { change: Change; maximum: number }) {
  const { current, previous, delta, relative } = change;
  const language = desktopLanguage();
  return (
    <>
      {[current, previous].map((sample, index) => (
        <td key={index}>
          {sample?.value?.toLocaleString(language) ?? '—'}
          {sample?.partial && (
            <small>
              {t('settings.usageCompare.coverage', {
                reported: sample.reported,
                records: sample.records,
              })}
            </small>
          )}
          {maximum > 0 && !sample?.partial && sample?.value != null && (
            <span className="usage-compare-track" aria-hidden="true">
              <span
                className="usage-compare-bar"
                style={{ width: (sample.value / maximum) * 100 + '%' }}
              />
            </span>
          )}
        </td>
      ))}
      <td>
        {delta === null ? (
          <small>
            {!current
              ? t('settings.usageCompare.onlyBefore')
              : !previous
                ? t('settings.usageCompare.onlyNow')
                : t('settings.usageCompare.incomplete')}
          </small>
        ) : (
          <>
            {delta.toLocaleString(language, { signDisplay: 'exceptZero' })}
            {relative !== null && (
              <small>
                {relative.toLocaleString(language, {
                  style: 'percent',
                  signDisplay: 'exceptZero',
                  ...(relative && Math.abs(relative) < 0.001
                    ? { maximumSignificantDigits: 2 }
                    : { maximumFractionDigits: 1 }),
                })}
              </small>
            )}
          </>
        )}
      </td>
    </>
  );
}
