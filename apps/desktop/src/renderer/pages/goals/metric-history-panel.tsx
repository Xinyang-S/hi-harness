import { useLayoutEffect, useRef, useState } from 'react';
import type { GoalMetricPage } from '@hi-harness/contracts';
import { desktopIdentity } from '../../host/account-client.js';
import { client } from '../../host/chat-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import {
  appendMetrics,
  maxMetricPages,
  metricLabels,
  metricSeries,
  type MetricAnchor,
  type MetricHistory,
} from './metric-history.js';
import './metric-history.css';

type Report = GoalMetricPage['reports'][number];

export function MetricHistoryPanel({ anchor }: { anchor: MetricAnchor }) {
  const labels = metricLabels(anchor.card);
  const [label, setLabel] = useState(labels[0] ?? '');
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<MetricHistory>();
  const [status, setStatus] = useState<'ready' | 'loading' | 'failed'>('ready');
  const [visible, setVisible] = useState(8);
  const request = useRef(0);

  function reset() {
    request.current++;
    setHistory(undefined);
    setOpen(false);
    setStatus('ready');
    setVisible(8);
  }
  useLayoutEffect(() => {
    window.addEventListener('hh-identity-changed', reset);
    return () => {
      request.current++;
      window.removeEventListener('hh-identity-changed', reset);
    };
  }, []);

  async function load() {
    if (status === 'loading' || (history && (!history.cursor || history.pages >= maxMetricPages)))
      return;
    const id = ++request.current;
    const identity = desktopIdentity();
    setOpen(true);
    setStatus('loading');
    try {
      const page = await client.goalMetricHistory(anchor.updateId, history?.cursor);
      if (request.current !== id) return;
      if (identity !== desktopIdentity()) {
        reset();
        return;
      }
      setHistory(appendMetrics(anchor, history, page));
      setStatus('ready');
    } catch {
      if (id === request.current) setStatus('failed');
    }
  }
  const series = history && metricSeries(history, label);
  const chart = series?.chart;
  const delta =
    chart &&
    (chart.unit === '%'
      ? t('desktop.metric.points', { delta: chart.delta })
      : [chart.delta, chart.unit].filter(Boolean).join(' '));
  if (!labels.length) return <p>{t('desktop.metric.ambiguous')}</p>;
  return (
    <div className="metric-history">
      <button
        type="button"
        className="pill"
        aria-expanded={open}
        onClick={() => (open ? reset() : void load())}
      >
        {t(open ? 'desktop.metric.close' : 'desktop.metric.open')}
      </button>
      {open && (
        <>
          <p>{t('desktop.metric.scope')}</p>
          {labels.length < anchor.card.metrics.length && <p>{t('desktop.metric.ambiguous')}</p>}
          <div className="metric-choices">
            {labels.map((name) => (
              <button
                type="button"
                key={name}
                className="pill"
                aria-pressed={name === label}
                onClick={() => {
                  setLabel(name);
                  setVisible(8);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          {history && series && (
            <>
              <p role="status">
                {t('desktop.metric.count', {
                  examined: history.examined,
                  count: series.rows.length,
                })}
              </p>
              <strong>
                {delta
                  ? t('desktop.metric.delta', { change: delta })
                  : t(series.rows.length < 2 ? 'desktop.metric.short' : 'desktop.metric.text')}
              </strong>
              <ol className="metric-values">
                {series.rows.slice(0, visible).map(({ metric, report }, index) => {
                  const older = series.rows[index + 1]?.metric;
                  const bar = chart?.bars[index];
                  return (
                    <li key={report.updateId}>
                      <div className="metric-source">
                        <time dateTime={report.publishedAt}>
                          {new Date(report.publishedAt).toLocaleString(desktopLanguage(), {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </time>
                        {report.updateId === anchor.updateId && (
                          <small>{t('desktop.metric.current')}</small>
                        )}
                      </div>
                      <div className="metric-measure">
                        {chart && bar && (
                          <div className="metric-scale" aria-hidden="true">
                            <i style={{ left: bar.start + '%', width: bar.width + '%' }} />
                            <span style={{ left: chart.zero + '%' }} />
                          </div>
                        )}
                        <strong>{metric.value}</strong>
                      </div>
                      <div className="metric-source">
                        <span>{t('desktop.metric.target', { target: metric.target })}</span>
                        {older && older.target !== metric.target && (
                          <small>{t('desktop.metric.changed')}</small>
                        )}
                      </div>
                      <p>{metric.note}</p>
                      <ReportText key={label} anchor={anchor} report={report} />
                    </li>
                  );
                })}
              </ol>
              {visible < series.rows.length && (
                <button type="button" className="pill" onClick={() => setVisible((n) => n + 8)}>
                  {t('desktop.metric.more')}
                </button>
              )}
            </>
          )}
          {status === 'loading' ? (
            <p role="status">{t('desktop.metric.loading')}</p>
          ) : status === 'failed' ? (
            <>
              <p role="alert">{t('desktop.metric.failure')}</p>
              <button className="pill" type="button" onClick={() => void load()}>
                {t('desktop.task.timelineRetry')}
              </button>
            </>
          ) : (
            history?.cursor &&
            (history.pages < maxMetricPages ? (
              <button type="button" className="pill" onClick={() => void load()}>
                {t('desktop.metric.older')}
              </button>
            ) : (
              <p>{t('desktop.metric.capped')}</p>
            ))
          )}
        </>
      )}
    </div>
  );
}

function ReportText({ anchor, report }: { anchor: MetricAnchor; report: Report }) {
  const [content, setContent] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(0);
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  async function read() {
    const id = ++request.current;
    const identity = desktopIdentity();
    setLoading(true);
    setError(false);
    try {
      const detail = await client.goalUpdateDetailV2(report.updateId);
      if (id !== request.current) return;
      if (
        identity !== desktopIdentity() ||
        detail.updateId !== report.updateId ||
        detail.seq !== report.seq ||
        detail.goalId !== anchor.goalId ||
        detail.taskId !== anchor.taskId ||
        detail.card?.title !== anchor.card.title ||
        detail.publishedAt !== report.publishedAt ||
        detail.title !== report.title
      )
        throw new Error();
      setContent(detail.content.trim());
    } catch {
      if (id === request.current) setError(true);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }
  return (
    <div className="metric-report">
      <span>{report.title}</span>
      <button
        type="button"
        className="pill"
        disabled={loading}
        aria-expanded={content !== undefined}
        onClick={() => (content === undefined ? void read() : setContent(undefined))}
      >
        {t(
          loading
            ? 'desktop.goal.detailLoading'
            : content === undefined
              ? 'desktop.metric.show'
              : 'desktop.metric.hide',
        )}
      </button>
      {error && <p role="alert">{t('desktop.goal.detailFailed')}</p>}
      {content !== undefined && (
        <div className="metric-report-text">{content || t('desktop.metric.noText')}</div>
      )}
    </div>
  );
}
