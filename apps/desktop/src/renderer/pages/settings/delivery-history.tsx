import { useState, useEffect, useRef } from 'react';
import type { ProactiveDeliveryHistory } from '@hi-harness/contracts';
import { Button } from '@heroui/react/button';
import { client } from '../../host/chat-client.js';
import { desktopIdentity } from '../../host/account-client.js';
import { t } from '../../i18n/locale.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { SettingsChoice } from './settings-choice.js';
import { SettingsFieldGroup } from './settings-field-group.js';
import { SettingsFormRow } from './settings-form-row.js';
import { DeliveryList, filters, type DeliveryFilter } from './delivery-list.js';

export function DeliveryHistory() {
  const [history, setHistory] = useState<ProactiveDeliveryHistory>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<DeliveryFilter>('all');
  const version = useRef(0);
  function close() {
    version.current++;
    setHistory(undefined);
    setLoading(false);
    setFailed(false);
    setFilter('all');
  }
  useEffect(() => {
    window.addEventListener('hh-identity-changed', close);
    return () => {
      version.current++;
      window.removeEventListener('hh-identity-changed', close);
    };
  }, []);
  async function load() {
    const identity = desktopIdentity();
    const id = ++version.current;
    setLoading(true);
    setFailed(false);
    try {
      const result = await client.recentDeliveries();
      if (id === version.current && identity === desktopIdentity()) setHistory(result);
    } catch {
      if (id === version.current && identity === desktopIdentity()) setFailed(true);
    } finally {
      if (id === version.current) setLoading(false);
    }
  }
  return (
    <SettingsFieldGroup
      title={t('settings.deliveries.title')}
      cardClassName="settings-form-group settings-rows-card"
    >
      <SettingsFormRow
        label={t('settings.deliveries.why')}
        description={t('settings.deliveries.intro')}
        action={
          <>
            {history && (
              <Button variant="ghost" size="sm" onPress={close}>
                {t('settings.deliveries.hide')}
              </Button>
            )}
            <Button variant="secondary" size="sm" isDisabled={loading} onPress={() => void load()}>
              {loading
                ? t('settings.deliveries.load')
                : failed
                  ? t('settings.connections.retry')
                  : history
                    ? t('settings.deliveries.refresh')
                    : t('settings.deliveries.show')}
            </Button>
          </>
        }
      >
        {failed && (
          <FeedbackToast tone="danger" timeout={0}>
            {history ? t('settings.deliveries.stale') : t('settings.deliveries.failed')}
          </FeedbackToast>
        )}
      </SettingsFormRow>
      {history && (
        <SettingsFormRow
          label={t('settings.deliveries.filter')}
          action={
            <SettingsChoice
              label={t('settings.deliveries.filter')}
              value={filter}
              options={filters.map((value) => ({
                value,
                label: t(`settings.deliveries.${value}`),
              }))}
              onChange={(value) => setFilter(filters.find((f) => f === value) ?? 'all')}
            />
          }
        >
          <DeliveryList history={history} filter={filter} />
        </SettingsFormRow>
      )}
    </SettingsFieldGroup>
  );
}
