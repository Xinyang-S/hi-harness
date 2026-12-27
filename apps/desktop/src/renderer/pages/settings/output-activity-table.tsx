import type { OutputActivityRow } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';

const outcomes = [
  'share',
  'conversationMessage',
  'conversationViewedOnly',
  'noConversationActivity',
  'pending',
] as const;

export function OutputActivityTable({ rows }: { rows: OutputActivityRow[] }) {
  if (rows.length === 0)
    return <p className="settings-form-description">{t('settings.output.activity.empty')}</p>;
  const percent = new Intl.NumberFormat(desktopLanguage(), {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const columns = rows.map((row) => {
    const active = row.conversationMessage + row.conversationViewedOnly;
    const total = active + row.noConversationActivity;
    return { ...row, active, total, share: total ? percent.format(active / total) : '—' };
  });
  const active = columns.reduce((sum, row) => sum + row.active, 0);
  const total = columns.reduce((sum, row) => sum + row.total, 0);
  return (
    <>
      <p className="settings-form-label">
        {total
          ? t('settings.output.activity.summary', { active, total })
          : t('settings.output.activity.pendingOnly')}
      </p>
      <table aria-label={t('settings.output.activity.caption')}>
        <thead>
          <tr>
            <td />
            {rows.map(({ decision }) => (
              <th key={decision} scope="col">
                {t(`settings.output.activity.${decision}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {outcomes.map((outcome) => (
            <tr key={outcome}>
              <th scope="row">{t(`settings.output.activity.${outcome}`)}</th>
              {columns.map((row) => (
                <td key={row.decision}>{row[outcome]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="settings-form-description">{t('settings.output.activity.note')}</p>
    </>
  );
}
