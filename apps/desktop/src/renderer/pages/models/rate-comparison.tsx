import { Fragment, useId, useState } from 'react';
import { Button } from '@heroui/react/button';
import { Input } from '@heroui/react/input';
import type { ModelUsageTotals } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import {
  emptyRates,
  estimate,
  formatAmount,
  rateFields,
  splitTokens,
  type Rates,
  type TokenSplit,
} from './usage-rates.js';
import './rate-comparison.css';

export function RateComparison({ totals }: { totals: ModelUsageTotals }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const split = splitTokens(totals);
  return (
    <div className="usage-rate-comparison">
      <Button
        size="sm"
        variant="secondary"
        aria-expanded={open}
        aria-controls={id}
        onPress={() => setOpen(!open)}
      >
        {t('settings.rates.compare')}
      </Button>
      <div hidden={!open} id={id}>
        {open &&
          (split ? (
            <RateEditor split={split} totals={totals} />
          ) : (
            <p role="status" className="usage-note">
              {totals.usageCalls ? t('settings.rates.badCounts') : t('settings.rates.missing')}
            </p>
          ))}
      </div>
    </div>
  );
}

const plans = ['A', 'B'] as const;

function RateEditor({ split, totals }: { split: TokenSplit; totals: ModelUsageTotals }) {
  const missing = totals.calls - totals.usageCalls;
  const measured = { ...split, reads: totals.cachedInputTokens, writes: totals.cacheWriteTokens };
  const [rates, setRates] = useState<{ A: Rates; B: Rates }>({ A: emptyRates, B: emptyRates });
  const invalidId = useId();
  const language = desktopLanguage();
  const titles = {
    input: t('settings.rates.base'),
    reads: t('settings.modelUsage.cacheReads'),
    writes: t('settings.modelUsage.cacheWrites'),
    output: t('settings.modelUsage.output'),
  };
  const results = { A: estimate(split, rates.A), B: estimate(split, rates.B) };
  const invalid = results.A.invalid.length + results.B.invalid.length > 0;
  const amounts = { A: results.A.total, B: results.B.total };
  return (
    <>
      <p className="usage-note">{t('settings.rates.intro')}</p>
      <div className="usage-rates-grid">
        <strong>{t('settings.rates.tokens')}</strong>
        {plans.map((plan) => (
          <strong key={plan}>{t(`settings.rates.${plan}`)}</strong>
        ))}
        {rateFields.map((field) => (
          <Fragment key={field}>
            <div>
              {titles[field]}
              <small>{measured[field]?.toLocaleString(language) ?? '—'}</small>
            </div>
            {plans.map((plan) => {
              const bad = results[plan].invalid.includes(field);
              const value = measured[field] === null ? undefined : results[plan].amounts?.[field];
              const optional = field === 'reads' || field === 'writes';
              return (
                <div key={plan}>
                  <Input
                    aria-label={t(`settings.rates.${plan}`) + ' · ' + titles[field]}
                    aria-invalid={bad || undefined}
                    aria-describedby={bad ? invalidId : undefined}
                    autoComplete="off"
                    inputMode="decimal"
                    value={rates[plan][field]}
                    placeholder={optional ? t('settings.rates.fallback') : '—'}
                    onChange={(event) => {
                      const text = event.target.value;
                      setRates((current) => ({
                        ...current,
                        [plan]: { ...current[plan], [field]: text },
                      }));
                    }}
                  />
                  {value !== undefined && (
                    <small>
                      {t('settings.rates.cost', { amount: formatAmount(value, language) })}
                    </small>
                  )}
                </div>
              );
            })}
          </Fragment>
        ))}
      </div>
      {invalid && (
        <p id={invalidId} className="usage-rates-error" role="alert">
          {t('settings.rates.invalid')}
        </p>
      )}
      <div className="usage-rates-actions">
        <Button size="sm" variant="secondary" onPress={() => setRates({ ...rates, B: rates.A })}>
          {t('settings.rates.duplicate')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onPress={() => setRates({ A: emptyRates, B: emptyRates })}
        >
          {t('settings.rates.clear')}
        </Button>
      </div>
      <div role="status" className="usage-rates-results">
        {amounts.A === undefined && amounts.B === undefined ? (
          <p className="usage-note">{t('settings.rates.needed')}</p>
        ) : (
          <>
            <div className="usage-rates-grid">
              <span>{t('settings.rates.total')}</span>
              {plans.map((plan) => {
                const amount = amounts[plan];
                return (
                  <strong key={plan}>
                    {amount === undefined ? '—' : formatAmount(amount, language)}
                  </strong>
                );
              })}
            </div>
            {amounts.A !== undefined && amounts.B !== undefined && (
              <div className="usage-rates-difference">
                <span>{t('settings.rates.delta')}</span>
                <strong>{formatAmount(amounts.B - amounts.A, language)}</strong>
              </div>
            )}
          </>
        )}
        {missing > 0 && (
          <p className="usage-note">{t('settings.rates.partial', { count: missing })}</p>
        )}
      </div>
      <p className="usage-note">{t('settings.rates.help')}</p>
    </>
  );
}
