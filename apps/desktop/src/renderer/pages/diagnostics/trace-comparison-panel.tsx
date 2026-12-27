import { useState } from 'react';
import type { DebugTrace } from '@hi-harness/observability';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { UiSelect } from '../../ui/ui-select.js';
import { duration, isRunTrace } from './runtime-trace-layout.js';
import { compareIntervals, summarizeTimings } from './trace-comparison.js';
import './trace-comparison.css';

function ComparisonRow({
  label,
  times,
}: {
  label: string;
  times: ReturnType<typeof compareIntervals>;
}) {
  const { base, next, change } = times;
  return (
    <tr>
      <th scope="row">{label}</th>
      {[base, next].map((item, i) => (
        <td key={i}>
          {item ? duration(item.duration) : '—'}
          {item && item.count > 1 && <small> × {item.count}</small>}
        </td>
      ))}
      <td>
        {change === undefined
          ? '—'
          : (change <= -0.05 ? '−' : change >= 0.05 ? '+' : '') + duration(Math.abs(change))}
      </td>
    </tr>
  );
}

function ComparisonTable({
  baseline,
  comparison,
}: {
  baseline: DebugTrace;
  comparison: DebugTrace;
}) {
  const base = summarizeTimings(baseline);
  const next = summarizeTimings(comparison);
  const rows = {
    window: t('trace.compare.window'),
    firstText: t('desktop.trace.firstTextChain'),
    queue: t('desktop.trace.dequeue'),
    context: t('desktop.trace.assembleContext'),
    create: t('desktop.trace.createSession'),
    resume: t('desktop.trace.resumeSession'),
    fork: t('trace.compare.fork'),
    accept: t('trace.compare.accept'),
    tool: t('trace.compare.tools'),
  };
  const tools = [...new Set([...base.tools.keys(), ...next.tools.keys()])]
    .map((name) => ({
      name,
      times: compareIntervals(base.tools.get(name), next.tools.get(name)),
    }))
    .sort(
      (a, b) =>
        Math.max(b.times.base?.duration ?? 0, b.times.next?.duration ?? 0) -
        Math.max(a.times.base?.duration ?? 0, a.times.next?.duration ?? 0),
    );
  return (
    <>
      <p className="runtime-trace-hint">{t('trace.compare.hint')}</p>
      {(base.partial || next.partial) && (
        <p className="runtime-trace-hint" role="status">
          {t('trace.compare.partial')}
        </p>
      )}
      <div className="runtime-trace-scroll">
        <table className="trace-comparison-table" aria-label={t('trace.compare.open')}>
          <thead>
            <tr>
              <th scope="col">{t('desktop.trace.call')}</th>
              <th scope="col">{t('trace.compare.baseline')}</th>
              <th scope="col">{t('trace.compare.comparison')}</th>
              <th scope="col">{t('trace.compare.change')}</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(rows) as (keyof typeof rows)[]).map((key) => {
              const times = compareIntervals(base.metrics[key], next.metrics[key]);
              if (!times.base && !times.next && key !== 'firstText') return null;
              return <ComparisonRow key={key} label={rows[key]} times={times} />;
            })}
            <tr>
              <th scope="row">{t('trace.compare.errors')}</th>
              <td>{base.errors}</td>
              <td>{next.errors}</td>
              <td>
                {next.errors > base.errors ? '+' : ''}
                {next.errors - base.errors}
              </td>
            </tr>
          </tbody>
          {tools.length > 0 && (
            <tbody>
              <tr>
                <th scope="rowgroup" colSpan={4}>
                  {t('trace.compare.namedTools')}
                </th>
              </tr>
              {tools.slice(0, 10).map(({ name, times }) => (
                <ComparisonRow key={name} label={name} times={times} />
              ))}
            </tbody>
          )}
        </table>
      </div>
    </>
  );
}

function traceLabel(trace: DebugTrace) {
  const harness = trace.spans.find((span) => typeof span.attributes['hh.harness'] === 'string')
    ?.attributes['hh.harness'];
  return [
    new Date(trace.startTime).toLocaleString(desktopLanguage(), { hour12: false }),
    harness,
    trace.traceId.slice(0, 8),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function TraceComparison({
  executions,
  onInspect,
}: {
  executions: readonly DebugTrace[];
  onInspect: (traceId: string) => void;
}) {
  // Hold IDs only. A refreshed or evicted trace must never be compared using
  // an older copy, even when the same panel stays open across polls.
  const [pair, setPair] = useState<{ base: string; next: string }>();
  const runs = executions.filter(isRunTrace);
  const baseline = runs.find((run) => run.traceId === pair?.base);
  const comparison = runs.find((run) => run.traceId === pair?.next);
  if (!runs.length && !pair) return null;
  const choices = pair
    ? runs
        .filter((run, index) => index < 50 || run === baseline || run === comparison)
        .map((run) => ({ value: run.traceId, label: traceLabel(run) }))
    : [];
  return (
    <section className="trace-comparison" aria-label={t('trace.compare.open')}>
      <div className="runtime-trace-controls">
        <button
          type="button"
          aria-expanded={!!pair}
          onClick={() =>
            setPair(
              pair || !runs[0]
                ? undefined
                : {
                    base: (runs[1] ?? runs[0]).traceId,
                    next: runs[1] ? runs[0].traceId : '',
                  },
            )
          }
        >
          {pair ? t('trace.compare.close') : t('trace.compare.open')}
        </button>
        {pair && baseline && comparison && (
          <>
            <button type="button" onClick={() => setPair({ base: pair.next, next: pair.base })}>
              {t('trace.compare.swap')}
            </button>
            <button type="button" onClick={() => onInspect(baseline.traceId)}>
              {t('trace.compare.inspectBaseline')}
            </button>
            <button type="button" onClick={() => onInspect(comparison.traceId)}>
              {t('trace.compare.inspectComparison')}
            </button>
          </>
        )}
      </div>
      {pair && (
        <>
          <p className="runtime-trace-hint">{t('trace.compare.scope')}</p>
          <div className="trace-comparison-pickers">
            <UiSelect
              label={t('trace.compare.baseline')}
              value={baseline?.traceId ?? ''}
              options={choices.map((item) => ({ ...item, disabled: item.value === pair.next }))}
              onChange={(base) => setPair({ ...pair, base })}
            />
            <UiSelect
              label={t('trace.compare.comparison')}
              value={comparison?.traceId ?? ''}
              options={choices.map((item) => ({ ...item, disabled: item.value === pair.base }))}
              onChange={(next) => setPair({ ...pair, next })}
            />
          </div>
          {baseline && comparison && baseline !== comparison ? (
            <ComparisonTable baseline={baseline} comparison={comparison} />
          ) : (
            <p role="status" className="runtime-trace-hint">
              {runs.length < 2 ? t('trace.compare.wait') : t('trace.compare.choose')}
            </p>
          )}
        </>
      )}
    </section>
  );
}
