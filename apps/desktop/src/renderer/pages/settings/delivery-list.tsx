import type { ProactiveDelivery, ProactiveDeliveryHistory } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import './delivery-list.css';

export const filters = ['all', 'delayed', 'quiet', 'problem'] as const;
export type DeliveryFilter = (typeof filters)[number];

function match(item: ProactiveDelivery, filter: DeliveryFilter) {
  switch (filter) {
    case 'delayed':
      return item.status === 'deferred';
    case 'problem':
      return [item.status, item.desktop?.state].some(
        (value) => value === 'failed' || value === 'unknown_outcome',
      );
    case 'quiet':
      return (
        item.status === 'suppressed' ||
        item.desktop?.state === 'suppressed' ||
        (item.status === 'written' &&
          !item.desktop &&
          (item.decision === 'inapp' || item.decision === 'digest'))
      );
    case 'all':
      return true;
  }
}

export function DeliveryList({
  history,
  filter,
}: {
  history: ProactiveDeliveryHistory;
  filter: DeliveryFilter;
}) {
  const rows = history.items.filter((item) => match(item, filter));
  const formatter = new Intl.DateTimeFormat(desktopLanguage(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'shortOffset',
  });
  const time = (value: string) =>
    Number.isFinite(Date.parse(value)) ? formatter.format(new Date(value)) : value;
  return (
    <div className="output-delivery-list">
      <div role="status">
        {t('settings.deliveries.result', {
          shown: rows.length,
          total: history.items.length,
          scanned: history.scanned,
        })}
        {!rows.length && (
          <p>
            {history.items.length ? t('settings.deliveries.none') : t('settings.deliveries.empty')}
          </p>
        )}
      </div>
      {!!rows.length && (
        <>
          <p>{t('settings.deliveries.tip')}</p>
          <ol>
            {rows.map(
              (
                { createdAt, subject, status, reason, decision, desktop, writtenAt, nextReviewAt },
                i,
              ) => {
                const detail = reason
                  ? t(`settings.deliveries.why.${reason}`)
                  : decision === 'digest' || decision === 'inapp'
                    ? t(`settings.deliveries.via.${decision}`)
                    : undefined;
                return (
                  <li key={i}>
                    <div>
                      <strong>
                        {t(`settings.deliveries.${subject}`)} ·{' '}
                        {t(`settings.deliveries.status.${status}`)}
                        {detail && ' · ' + detail}
                      </strong>
                      <time dateTime={createdAt}>{time(createdAt)}</time>
                    </div>
                    {writtenAt && (
                      <p>{t('settings.deliveries.written', { time: time(writtenAt) })}</p>
                    )}
                    {nextReviewAt && (
                      <p>{t('settings.deliveries.next', { time: time(nextReviewAt) })}</p>
                    )}
                    {desktop && (
                      <p>
                        {t(`settings.deliveries.channel.${desktop.channel}`)} ·{' '}
                        {desktop.acceptedAt
                          ? t('settings.deliveries.received', { time: time(desktop.acceptedAt) })
                          : t(`settings.deliveries.state.${desktop.state}`)}
                      </p>
                    )}
                  </li>
                );
              },
            )}
          </ol>
        </>
      )}
    </div>
  );
}
