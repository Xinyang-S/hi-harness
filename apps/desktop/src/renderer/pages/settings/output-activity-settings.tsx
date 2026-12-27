import { Button } from '@heroui/react/button';
import { useEffect, useId, useState } from 'react';
import type { OutputActivity } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { OutputActivityTable } from './output-activity-table.js';
import { SettingsChoice } from './settings-choice.js';
import { SettingsFormRow } from './settings-form-row.js';
import './output-activity.css';

function ActivityReport({ days }: { days: 7 | 30 }) {
  const [report, setReport] = useState<OutputActivity | 'failed'>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    client.outputActivity(days).then(
      (data) => {
        if (current) setReport(data);
      },
      () => {
        if (current) setReport('failed');
      },
    );
    return () => {
      current = false;
    };
  }, [days, attempt]);

  if (!report) return <LoadingLabel>{t('settings.memory.loading')}</LoadingLabel>;
  if (report === 'failed')
    return (
      <div className="settings-inline-actions">
        <span className="settings-form-description">{t('settings.output.activity.error')}</span>
        <Button
          size="sm"
          variant="ghost"
          onPress={() => {
            setReport(undefined);
            setAttempt((n) => n + 1);
          }}
        >
          {t('settings.connections.retry')}
        </Button>
      </div>
    );
  return <OutputActivityTable rows={report.byDecision} />;
}

export function OutputActivitySettings() {
  const [expanded, setExpanded] = useState(false);
  const [days, setDays] = useState<7 | 30>(7);
  const id = useId();
  return (
    <SettingsFormRow
      label={t('settings.output.activity.title')}
      description={t('settings.output.activity.hint')}
      action={
        <Button
          size="sm"
          variant="secondary"
          aria-expanded={expanded}
          aria-controls={id}
          onPress={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'settings.output.activity.hide' : 'settings.output.activity.show')}
        </Button>
      }
    >
      <div id={id} hidden={!expanded}>
        {expanded && (
          <div className="output-activity">
            <div className="output-activity-period">
              <span className="settings-form-description">
                {t('settings.output.activity.period')}
              </span>
              <SettingsChoice
                label={t('settings.output.activity.period')}
                value={String(days)}
                options={[7, 30].map((days) => ({
                  value: String(days),
                  label: t('settings.output.activity.days', { days }),
                }))}
                onChange={(v) => setDays(v === '30' ? 30 : 7)}
              />
            </div>
            <div aria-live="polite">
              <ActivityReport key={days} days={days} />
            </div>
          </div>
        )}
      </div>
    </SettingsFormRow>
  );
}
