import { useEffect, useId, useState } from 'react';
import {
  nextThemeChange,
  scheduledMode,
  validSchedule,
  watchThemeSchedule,
  type ThemeSchedule,
} from '../../app/themes/theme-schedule.js';
import { appearance, updateAppearance, useAppearance } from '../../app/themes/preferences.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { SettingsTimeSelect } from './settings-time-select.js';
import './theme-schedule-editor.css';

function Summary({ schedule, preview = false }: { schedule: ThemeSchedule; preview?: boolean }) {
  const [, refresh] = useState(0);
  useEffect(() => watchThemeSchedule(schedule, () => refresh((i) => i + 1)), [schedule]);
  const now = new Date();
  const next = nextThemeChange(schedule, now);
  return (
    <span className="theme-time-summary" role="status">
      {next
        ? t(preview ? 'skin.schedule.preview' : 'skin.schedule.summary', {
            current: t(`skin.${scheduledMode(schedule, now)}`),
            next: t(`skin.${next.mode}`),
            time: new Intl.DateTimeFormat(desktopLanguage(), {
              weekday: 'short',
              hour: '2-digit',
              minute: '2-digit',
              hourCycle: 'h23',
              timeZoneName: 'short',
            }).format(next.at),
          })
        : t('skin.schedule.local')}
    </span>
  );
}

export function ThemeScheduleEditor({
  editing,
  edit,
}: {
  editing: boolean;
  edit(open: boolean): void;
}) {
  const saved = useAppearance();
  const [draft, setDraft] = useState(saved.schedule);
  const [error, setError] = useState(false);
  const errorId = useId();
  useEffect(() => {
    setDraft(saved.schedule);
    setError(false);
  }, [saved, editing]);
  const valid = validSchedule(draft);
  function change(patch: Partial<ThemeSchedule>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setError(false);
  }
  function save() {
    if (!valid || appearance() !== saved) return;
    try {
      updateAppearance({ mode: 'scheduled', schedule: draft });
      edit(false);
    } catch {
      setError(true);
    }
  }
  if (!editing) {
    if (saved.mode !== 'scheduled') return null;
    return (
      <div className="skin-actions theme-time-active">
        <Summary schedule={saved.schedule} />
        <button type="button" onClick={() => edit(true)}>
          {t('skin.schedule.edit')}
        </button>
      </div>
    );
  }
  return (
    <div className="theme-time-editor">
      <div className="theme-time-fields">
        {(['light', 'dark'] as const).map((mode) => (
          <SettingsTimeSelect
            key={mode}
            label={t(`skin.schedule.${mode}`)}
            hour={Math.floor(draft[mode] / 60)}
            minute={draft[mode] % 60}
            errorId={!valid ? errorId : undefined}
            onTime={(hour, minute) => change({ [mode]: hour * 60 + minute })}
          />
        ))}
      </div>
      <div>{t('skin.schedule.local')}</div>
      {valid ? (
        <Summary schedule={draft} preview />
      ) : (
        <span id={errorId} role="alert">
          {t('skin.schedule.invalid')}
        </span>
      )}
      {error && <span role="alert">{t('skin.saveFailed')}</span>}
      <div className="skin-actions">
        <button type="button" onClick={() => edit(false)}>
          {t('desktop.action.cancel')}
        </button>
        <button type="button" className="theme-time-save" disabled={!valid} onClick={save}>
          {t('skin.schedule.save')}
        </button>
      </div>
    </div>
  );
}
