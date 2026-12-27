import { Radio } from '@heroui/react/radio';
import { RadioGroup } from '@heroui/react/radio-group';
import { Label } from '@heroui/react/label';
import { Icon } from '../../ui/components.js';
import {
  type AppearancePreferences,
  desktopAccentChoices,
  desktopAccents,
  desktopAccent,
  type DesktopAccent,
} from '../../app/themes/preferences.js';
import { useId, useState } from 'react';
import { ThemeScheduleEditor } from './theme-schedule-editor.js';
import {
  requestWorkbenchMode,
  useDesktopColorMode,
  isWorkbenchPagePreview,
} from '../../app/desktop-color-mode.js';
import { t } from '../../i18n/locale.js';
import { SettingsFormRow } from './settings-form-row.js';
type DisplayMode = AppearancePreferences['mode'];
export function AppearanceSettings({
  value: selection,
  onChange = requestWorkbenchMode,
}: {
  value?: DisplayMode;
  onChange?: (mode: Exclude<DisplayMode, 'scheduled'>) => void;
}) {
  const mode = useDesktopColorMode();
  const [editing, setEditing] = useState(false);
  const preview = isWorkbenchPagePreview();
  return (
    <>
      <div className="skin-actions appearance-settings">
        <strong>{t('skin.mode')}</strong>
        <div className="skin-modes" role="group" aria-label={t('skin.mode')}>
          {(['light', 'dark', 'system'] as const).map((value) =>
            preview && value === 'system' ? null : (
              <button
                key={value}
                type="button"
                aria-pressed={(selection ?? mode) === value}
                onClick={() => {
                  setEditing(false);
                  onChange(value);
                }}
              >
                {t(`skin.${value}`)}
              </button>
            ),
          )}
          {!preview && selection !== undefined && (
            <button
              type="button"
              aria-pressed={selection === 'scheduled'}
              aria-expanded={editing}
              onClick={() => setEditing(!editing)}
            >
              {t('skin.scheduled')}
            </button>
          )}
        </div>
      </div>
      {!preview && selection !== undefined && (
        <ThemeScheduleEditor editing={editing} edit={setEditing} />
      )}
    </>
  );
}
export function AccentSettings({
  accent,
  onChange,
}: {
  accent: DesktopAccent;
  onChange: (accent: DesktopAccent) => void;
}) {
  const accentId = useId();
  return (
    <SettingsFormRow
      labelId={accentId}
      label={t('settings.appearance.accent')}
      action={
        <RadioGroup
          aria-labelledby={accentId}
          orientation="horizontal"
          value={accent}
          onChange={(value) => onChange(desktopAccent(value))}
          className="appearance-accents"
        >
          {desktopAccentChoices.map((choice) => (
            <Radio key={choice} value={choice}>
              <Radio.Content
                className={choice === 'theme' ? 'skin-follow-choice' : 'appearance-swatch'}
                data-ui-tooltip={t(`settings.appearance.accent.${choice}`)}
                style={
                  choice === 'theme'
                    ? {}
                    : {
                        backgroundColor: `var(--${desktopAccents[choice][0]})`,
                        color: `var(--${desktopAccents[choice][1]})`,
                      }
                }
              >
                <Label className={choice === 'theme' ? 'skin-follow' : 'visually-hidden'}>
                  {t(`settings.appearance.accent.${choice}`)}
                </Label>
                {accent === choice && <Icon name="check" />}
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>
      }
    />
  );
}
