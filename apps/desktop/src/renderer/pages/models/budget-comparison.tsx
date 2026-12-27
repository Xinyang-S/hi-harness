import { useId, useState } from 'react';
import type { BackgroundBudgetSnapshot } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { compareBudgetLimits, largestLimit } from './compare-budget-limits.js';
import './budget-comparison.css';

export function BudgetComparison({
  snapshot,
  value,
  disabled,
  stale,
  select,
}: {
  snapshot: BackgroundBudgetSnapshot;
  value: string;
  disabled: boolean;
  stale: boolean;
  select: (value: string) => void;
}) {
  const [extra, setExtra] = useState('');
  const id = useId();
  const format = (n: number) => n.toLocaleString(desktopLanguage());
  const result = compareBudgetLimits(snapshot, extra);
  const current = snapshot.limit === null ? 'unlimited' : String(snapshot.limit);
  const name = (limit: string) =>
    limit === 'unlimited' ? t('budget.unlimited') : format(Number(limit));
  function choice(key: string, balance: string, fraction?: number, exhausted = false) {
    const selected = value === key;
    return (
      <button
        key={key}
        type="button"
        className="budget-option"
        aria-pressed={selected}
        disabled={disabled}
        onClick={() => select(key)}
      >
        <span className="budget-option-name">
          {name(key)}
          {current === key && <small>{t('budget.compare.current')}</small>}
          {selected && current !== key && <small>{t('budget.compare.draft')}</small>}
        </span>
        <span className="budget-option-result" data-exhausted={exhausted}>
          {balance}
          {fraction !== undefined && (
            <span className="budget-option-track" aria-hidden="true">
              <span style={{ width: fraction * 100 + '%' }} />
            </span>
          )}
        </span>
      </button>
    );
  }
  return (
    <details className="ui-disclosure budget-comparison">
      <summary>{t('budget.compare.title')}</summary>
      {stale ? (
        <p role="status">{t('budget.loadError')}</p>
      ) : (
        <>
          <p className="usage-note">{t('budget.compare.help')}</p>
          {snapshot.pausedByUser && (
            <p className="budget-comparison-warning">{t('budget.compare.paused')}</p>
          )}
          <label className="budget-compare-input">
            <span>{t('budget.compare.extra')}</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={extra}
              placeholder="0"
              aria-describedby={id}
              aria-invalid={result.kind === 'invalid'}
              onChange={(event) => setExtra(event.target.value)}
            />
          </label>
          <div id={id} role="status" className="budget-comparison-summary">
            {result.kind === 'ready' ? (
              <>
                <strong>
                  {t('budget.compare.equation', {
                    used: format(result.used),
                    extra: format(result.extra),
                    total: format(result.total),
                  })}
                </strong>
                {result.missing > 0 && (
                  <p className="budget-comparison-warning">
                    {t('budget.compare.partial', {
                      missing: format(result.missing),
                      calls: format(snapshot.usage.background.calls),
                    })}
                  </p>
                )}
              </>
            ) : (
              <p className="budget-comparison-warning">
                {result.kind === 'invalid'
                  ? t('budget.compare.invalid', { max: format(largestLimit) })
                  : t('budget.compare.missing')}
              </p>
            )}
          </div>
          {result.kind === 'ready' && (
            <>
              <div
                className="budget-comparison-options"
                role="group"
                aria-label={t('budget.compare.title')}
              >
                {result.options.map(({ limit, delta, fraction }) => {
                  const amount = format(Math.abs(delta));
                  const balance =
                    delta === 0
                      ? t('budget.compare.reached')
                      : delta > 0
                        ? t('budget.compare.left', { amount })
                        : t('budget.compare.over', { amount });
                  return choice(String(limit), balance, fraction, delta <= 0);
                })}
                {choice('unlimited', t('budget.compare.noCap'))}
              </div>
              <p className="usage-note" role="status">
                {value === current
                  ? t('budget.compare.choose')
                  : t('budget.compare.selected', { limit: name(value) })}
              </p>
            </>
          )}
        </>
      )}
    </details>
  );
}
