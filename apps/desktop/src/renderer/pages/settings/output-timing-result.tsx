import type { OutputTimingPreview } from '@hi-harness/contracts';
import { desktopLanguage, t } from '../../i18n/locale.js';

function serviceTime(timezone: string) {
  try {
    const formatter = new Intl.DateTimeFormat(desktopLanguage(), {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'shortOffset',
    });
    return (iso: string) => formatter.format(new Date(iso));
  } catch {
    // A remote service may know a newer time zone than this desktop.
    return (iso: string) => iso;
  }
}

export function OutputTimingResult({ preview }: { preview: OutputTimingPreview }) {
  const { at, timezone, delay, remaining, dailyLimit } = preview;
  const format = serviceTime(timezone);
  return (
    <div className="settings-form-copy">
      <small className="settings-form-description">
        {t('settings.output.timing.at', { timezone, at: format(at) })}
      </small>
      <strong className="settings-form-label">
        {dailyLimit === 0
          ? t('settings.output.timing.off')
          : delay
            ? t('settings.output.timing.delayed', {
                reason: t(`settings.output.timing.${delay.reason}`),
                next: format(delay.nextReviewAt),
              })
            : t('settings.output.timing.allowed')}
      </strong>
      <small className="settings-form-description">
        {t('settings.output.timing.remaining', { remaining, limit: dailyLimit })}
        {at !== preview.observedAt &&
          ' · ' + t('settings.output.timing.snapshot', { time: format(preview.observedAt) })}
      </small>
    </div>
  );
}
