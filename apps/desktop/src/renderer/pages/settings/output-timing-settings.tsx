import { useEffect, useState } from 'react';
import { Button } from '@heroui/react/button';
import { I18nProvider } from '@heroui/react/rac';
import type { OutputTimingPreview } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { SettingsFormRow } from './settings-form-row.js';
import { SettingsTimeSelect } from './settings-time-select.js';
import { OutputTimingResult } from './output-timing-result.js';

export function OutputTimingSettings({
  defaultMinute,
  disabled,
}: {
  defaultMinute: number;
  disabled: boolean;
}) {
  const [minute, setMinute] = useState(defaultMinute);
  const [request, setRequest] = useState<{ minute?: number }>();
  const [result, setResult] = useState<OutputTimingPreview | 'loading' | 'error'>();
  useEffect(() => {
    if (!request) return;
    let active = true;
    client.previewOutputTiming(request.minute).then(
      (value) => {
        if (active) setResult(value);
      },
      () => {
        if (active) setResult('error');
      },
    );
    return () => {
      active = false;
    };
  }, [request]);

  function check(selectedMinute?: number) {
    setResult('loading');
    setRequest(selectedMinute === undefined ? {} : { minute: selectedMinute });
  }
  const busy = result === 'loading';
  return (
    <SettingsFormRow
      label={t('settings.output.timing.title')}
      description={t('settings.output.timing.hint')}
      action={
        <Button size="sm" variant="secondary" isDisabled={disabled || busy} onPress={() => check()}>
          {t('settings.output.timing.now')}
        </Button>
      }
    >
      {request && (
        <>
          <div className="settings-inline-actions">
            <I18nProvider locale={desktopLanguage()}>
              <SettingsTimeSelect
                label={t('settings.output.timing.next')}
                hour={Math.floor(minute / 60)}
                minute={minute % 60}
                disabled={busy}
                onTime={(hour, value) => {
                  setMinute(hour * 60 + value);
                  setResult(undefined);
                }}
              />
            </I18nProvider>
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => check(minute)}>
              {t('settings.output.timing.checkTime')}
            </Button>
          </div>
          <div role="status" aria-live="polite">
            {busy ? (
              <LoadingLabel>{t('settings.output.timing.loading')}</LoadingLabel>
            ) : result === 'error' ? (
              <FeedbackToast
                tone="danger"
                timeout={0}
                action={{
                  children: t('settings.connections.retry'),
                  onPress: () => check(request.minute),
                }}
              >
                {t('settings.output.timing.error')}
              </FeedbackToast>
            ) : (
              result && <OutputTimingResult preview={result} />
            )}
          </div>
        </>
      )}
    </SettingsFormRow>
  );
}
