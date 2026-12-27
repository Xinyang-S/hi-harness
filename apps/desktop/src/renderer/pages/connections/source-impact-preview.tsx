import { useId, useMemo, useState } from 'react';
import type { EventRecord } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { eventContent, webhookJson } from '../chat/activity.js';
import { sourceImpact, sourceThread } from './source-impact.js';
import './source-impact.css';

type Props = {
  selected: EventRecord;
  records: readonly EventRecord[];
  verification: boolean;
  goalNames: Readonly<Record<string, string>>;
};

export function SourceImpactPreview(props: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!sourceThread(props.selected)) return null;
  return (
    <div className="source-impact">
      <button
        type="button"
        className="pill"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {t('sourceImpact.title')}
      </button>
      <div hidden={!open} id={id}>
        {open && <Preview {...props} />}
      </div>
    </div>
  );
}

function Preview({ selected, records, verification, goalNames }: Props) {
  const [scope, setScope] = useState<'main' | 'all'>('main');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [limit, setLimit] = useState(8);
  const report = useMemo(
    () => sourceImpact(selected, records, scope, verification),
    [selected, records, scope, verification],
  );
  if (!report) return null;
  const { rows, totals, destinations, affected } = report;
  const visible = onlyChanged ? rows.filter((row) => row.changed) : rows;
  const labelsByTarget = destinations.map(({ target }, index) => {
    if (target.type === 'main_session') return t('settings.ingestion.mainChat');
    const title = Object.hasOwn(goalNames, target.id) ? goalNames[target.id] : undefined;
    return title || t('sourceImpact.unknownGoal', { number: index + 1 });
  });
  const names = new Map(
    destinations.map(({ target }, index) => {
      const name = labelsByTarget[index]!;
      const duplicate = labelsByTarget.indexOf(name) !== labelsByTarget.lastIndexOf(name);
      return [target, duplicate ? name + ' (' + (index + 1) + ')' : name] as const;
    }),
  );
  const labels = {
    accepted: t('sourceImpact.accepted'),
    queued: t('sourceImpact.queued'),
    unconfirmed: t('sourceImpact.unconfirmed'),
    wait: t('settings.activity.waitForMoreInformation'),
    expired: t('settings.ingestion.waitExpired'),
  };
  return (
    <section className="source-impact-body evidence" aria-label={t('sourceImpact.title')}>
      <strong>{t('sourceImpact.question')}</strong>
      <div className="source-impact-options">
        {(['main', 'all'] as const).map((value) => (
          <button
            type="button"
            className={'pill' + (scope === value ? ' primary' : '')}
            key={value}
            aria-pressed={scope === value}
            onClick={() => {
              setScope(value);
              setLimit(8);
            }}
          >
            {value === 'main' ? t('sourceImpact.main') : t('sourceImpact.all')}
          </button>
        ))}
      </div>
      <p>{t('sourceImpact.scope')}</p>
      <strong role="status">{t('sourceImpact.summary', { affected, count: rows.length })}</strong>
      <p>{t('sourceImpact.counts', totals)}</p>
      {destinations.map(({ target, counts, affected: included }) => (
        <div className="source-impact-target" key={JSON.stringify([target.type, target.id])}>
          <strong>{names.get(target)}</strong>
          <span>
            {included && Object.values(counts).some(Boolean)
              ? t('sourceImpact.included')
              : t('sourceImpact.kept')}
          </span>
          <p>{t('sourceImpact.counts', counts)}</p>
        </div>
      ))}
      <p>{t('sourceImpact.notes')}</p>
      <button
        type="button"
        className="pill"
        onClick={() => {
          setOnlyChanged(!onlyChanged);
          setLimit(8);
        }}
      >
        {onlyChanged ? t('sourceImpact.showAll') : t('sourceImpact.affectedOnly')}
      </button>
      {visible.length === 0 && <p>{t('sourceImpact.empty')}</p>}
      {visible.slice(0, limit).map(({ record, explicit, routes, changed }) => {
        const { timestamp } = record.received.event;
        const title = eventContent(record).title;
        return (
          <div key={record.eventId} className="source-impact-row">
            <time dateTime={timestamp}>
              {new Date(timestamp).toLocaleString(desktopLanguage(), { hour12: false })}
            </time>
            <strong>{title.length > 140 ? title.slice(0, 139) + '…' : title}</strong>
            {explicit ? (
              <p>{t('sourceImpact.explicit')}</p>
            ) : (
              <>
                {record.evaluation?.status !== 'decided' && <p>{t('sourceImpact.incomplete')}</p>}
                {!changed && !routes.length && record.evaluation?.status === 'decided' && (
                  <p>{t('sourceImpact.passive')}</p>
                )}
                {routes.map(({ destination, state }) => (
                  <p key={JSON.stringify([destination.target.type, destination.target.id])}>
                    {names.get(destination.target)} · {labels[state]} ·{' '}
                    {destination.affected && state !== 'expired'
                      ? t('sourceImpact.included')
                      : t('sourceImpact.kept')}
                  </p>
                ))}
              </>
            )}
            <OriginalBody record={record} />
          </div>
        );
      })}
      {visible.length > limit && (
        <button type="button" className="pill" onClick={() => setLimit(limit + 8)}>
          {t('sourceImpact.more', { count: visible.length - limit })}
        </button>
      )}
    </section>
  );
}

function OriginalBody({ record }: { record: EventRecord }) {
  const [open, setOpen] = useState(false);
  const body = record.received.event.body;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t('sourceImpact.original')}</summary>
      {open && <pre tabIndex={0}>{typeof body === 'string' ? body : webhookJson(body, 2)}</pre>}
    </details>
  );
}
