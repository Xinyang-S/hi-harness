import { useRef, useState } from 'react';
import type { Schedule } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';

type Preview =
  | { status: 'loading' | 'saving' | 'failed' | 'conflict' | 'unconfirmed' }
  | { status: 'ready'; following: string };

function occurrence(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat(desktopLanguage(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone,
    timeZoneName: 'shortOffset',
  }).format(new Date(iso));
}

export function SkipNext({
  schedule,
  onSaved,
}: {
  schedule: Schedule;
  onSaved(next: Schedule, warning: boolean): void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const sequence = useRef(0);
  const saving = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { scheduleId, version, nextFireAt, rule, timezone } = schedule;
  if (
    !nextFireAt ||
    rule.kind === 'once' ||
    schedule.state !== 'active' ||
    schedule.backgroundPause ||
    schedule.pauseReason
  )
    return null;
  const selected = nextFireAt;
  const busy = preview?.status === 'saving';

  function close() {
    sequence.current++;
    setPreview(undefined);
    trigger.current?.focus();
  }

  async function review() {
    const request = ++sequence.current;
    setPreview({ status: 'loading' });
    try {
      const { upcoming } = await client.previewGoalSchedule(scheduleId, version, {
        rule,
        timezone,
      });
      if (request !== sequence.current) return;
      const following = upcoming[1];
      setPreview(
        upcoming[0] === selected && following && Date.parse(following) > Date.parse(selected)
          ? { status: 'ready', following }
          : { status: 'conflict' },
      );
    } catch (error) {
      if (request === sequence.current)
        setPreview({
          status: error instanceof Error && error.message === 'conflict' ? 'conflict' : 'failed',
        });
    }
  }

  async function confirm() {
    if (saving.current || preview?.status !== 'ready') return;
    saving.current = true;
    setPreview({ status: 'saving' });
    try {
      const saved = await client.skipNextGoalSchedule(scheduleId, version, selected);
      onSaved(
        saved,
        !!(saved.notificationUnconfirmed?.length || saved.notificationWarnings?.length),
      );
    } catch (error) {
      setPreview({
        status: error instanceof Error && error.message === 'conflict' ? 'conflict' : 'unconfirmed',
      });
    } finally {
      saving.current = false;
    }
  }
  return (
    <div className="schedule-skip">
      <button
        type="button"
        className="pill"
        ref={trigger}
        aria-expanded={!!preview}
        disabled={busy}
        onClick={preview ? close : review}
      >
        {t('settings.scheduleSkip.review')}
      </button>
      {preview && (
        <div role="group" aria-label={t('settings.scheduleSkip.review')}>
          <div role="status">
            {preview.status === 'ready' ? (
              <>
                <p>
                  {t('settings.scheduleSkip.confirmTime', { time: occurrence(selected, timezone) })}
                </p>
                <p>
                  {t('settings.scheduleSkip.following', {
                    time: occurrence(preview.following, timezone),
                    zone: timezone,
                  })}
                </p>
              </>
            ) : (
              t(`settings.scheduleSkip.${preview.status}`)
            )}
          </div>
          <div className="schedule-skip-actions">
            <button type="button" className="pill" disabled={busy} onClick={close}>
              {t('desktop.action.cancel')}
            </button>
            {preview.status === 'ready' && (
              <button type="button" className="pill primary" onClick={confirm}>
                {t('settings.scheduleSkip.confirm')}
              </button>
            )}
            {preview.status === 'failed' && (
              <button type="button" className="pill" onClick={review}>
                {t('settings.schedules.retry')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
