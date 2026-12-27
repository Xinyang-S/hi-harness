import { useEffect, useState } from 'react';
import type { DeviceGrantView, DevicePlatform } from '@hi-harness/contracts';
import { deviceClient } from '../../host/chat-client.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { UiSelect } from '../../ui/ui-select.js';
import { deviceLabels } from './multi-device-labels.js';
import { SettingsFormDialog } from './settings-form-dialog.js';
import {
  inactiveDevices,
  revokeReviewedDevices,
  selectionLimit,
  type Age,
  type DeviceOutcome,
  type InactiveFilters,
} from './inactive-device-review.js';
import './inactive-device-dialog.css';

type Options = {
  formatPlatform(platform: DevicePlatform): string;
  updateDevices(devices: DeviceGrantView[]): void;
};
type Props = Options & { disabled: boolean };

export function InactiveDeviceReviewDialog({ disabled, ...props }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="pill" disabled={disabled} onClick={() => setOpen(true)}>
        {t('devices.inactive.open')}
      </button>
      {open && <DeviceReview {...props} close={() => setOpen(false)} />}
    </>
  );
}

function DeviceReview({ formatPlatform, updateDevices, close }: Options & { close(): void }) {
  const [filters, setFilters] = useState<InactiveFilters>({
    days: 30,
    platform: 'all',
    source: 'all',
  });
  const [load, setLoad] = useState(0);
  const [snapshot, setSnapshot] = useState<{ devices: DeviceGrantView[]; now: number }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [outcomes, setOutcomes] = useState<DeviceOutcome[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stale = false;
    void deviceClient.listDevices().then(
      ({ items }) => {
        if (stale) return;
        const devices = [...items];
        updateDevices(devices);
        setSnapshot({ devices, now: Date.now() });
      },
      () => !stale && setError(t('devices.inactive.loadError')),
    );
    return () => {
      stale = true;
    };
  }, [load, updateDevices]);

  const eligible = snapshot ? inactiveDevices(snapshot.devices, filters, snapshot.now) : [];
  const chosen = eligible.filter((device) => selected.includes(device.deviceId));
  const reviewing = !confirming && !outcomes;
  const display = outcomes ? outcomes.map((item) => item.device) : confirming ? chosen : eligible;
  const date = new Intl.DateTimeFormat(desktopLanguage(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const source = (device: DeviceGrantView) =>
    device.grantSource === 'password'
      ? t('devices.inactive.password')
      : t('devices.inactive.pairing');
  function filter(patch: Partial<InactiveFilters>) {
    setSelected([]);
    setFilters({ ...filters, ...patch });
  }

  function reload() {
    setError('');
    setConfirming(false);
    setOutcomes(undefined);
    setSelected([]);
    setSnapshot(undefined);
    setLoad((value) => value + 1);
  }
  async function submit() {
    if (outcomes || error) {
      reload();
      return;
    }
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    try {
      const results = await revokeReviewedDevices(deviceClient, chosen, filters.days);
      setOutcomes(results);
      try {
        const next = await deviceClient.listDevices();
        updateDevices([...next.items]);
      } catch {
        setError(t('devices.inactive.refreshError'));
      }
    } catch {
      setConfirming(false);
      setSelected([]);
      setSnapshot(undefined);
      setError(t('devices.inactive.loadError'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsFormDialog
      key={outcomes ? 'result' : confirming ? 'confirm' : 'review'}
      className="inactive-devices"
      title={
        outcomes
          ? t('devices.inactive.results')
          : confirming
            ? t('devices.inactive.confirm', { count: chosen.length })
            : t('devices.inactive.title')
      }
      description={
        outcomes
          ? t('devices.inactive.resultHint')
          : confirming
            ? t('devices.inactive.confirmHint')
            : t('devices.inactive.hint')
      }
      busy={busy}
      onSubmit={submit}
      submitDisabled={!outcomes && !error && !chosen.length}
      {...(confirming && !outcomes && { submitVariant: 'danger' as const })}
      submitLabel={
        busy ? (
          <LoadingLabel>{t('settings.devices.revoking')}</LoadingLabel>
        ) : outcomes || error ? (
          t('devices.inactive.refresh')
        ) : confirming ? (
          t('devices.inactive.revoke', { count: chosen.length })
        ) : (
          t('devices.inactive.review', { count: chosen.length })
        )
      }
      onClose={confirming && !outcomes ? () => setConfirming(false) : close}
      cancelLabel={confirming && !outcomes ? t('desktop.action.cancel') : t('settings.form.close')}
    >
      {error && <p role="alert">{error}</p>}
      {reviewing && snapshot && (
        <div className="inactive-device-filters">
          <UiSelect
            label={t('devices.inactive.age')}
            value={String(filters.days)}
            options={[7, 30, 90].map((days) => ({
              value: String(days),
              label: t('devices.inactive.days', { days }),
            }))}
            onChange={(value) => filter({ days: Number(value) as Age })}
          />
          <UiSelect
            label={t('devices.inactive.platform')}
            value={filters.platform}
            options={[
              { value: 'all', label: t('devices.inactive.allPlatforms') },
              ...(['ios', 'android', 'web', 'desktop'] as const).map((value) => ({
                value,
                label: formatPlatform(value),
              })),
            ]}
            onChange={(platform) => filter({ platform: platform as InactiveFilters['platform'] })}
          />
          <UiSelect
            label={t('devices.inactive.method')}
            value={filters.source}
            options={[
              { value: 'all', label: t('devices.inactive.allMethods') },
              { value: 'password', label: t('devices.inactive.password') },
              { value: 'pairing', label: t('devices.inactive.pairing') },
            ]}
            onChange={(source) => filter({ source: source as InactiveFilters['source'] })}
          />
        </div>
      )}
      {!snapshot && !error && <LoadingLabel>{t('devices.inactive.loading')}</LoadingLabel>}
      {reviewing && snapshot && !display.length && (
        <p role="status">{t('devices.inactive.empty')}</p>
      )}
      {reviewing && chosen.length === selectionLimit && (
        <p role="status">{t('devices.inactive.limit', { count: selectionLimit })}</p>
      )}
      {display.map((device, index) => {
        const { name, model } = deviceLabels(device);
        const checked = selected.includes(device.deviceId);
        const label = [name, model, device.deviceId.slice(-6)].filter(Boolean).join(' · ');
        const outcome = outcomes?.[index];
        return (
          <div className="inactive-device-row" key={device.deviceId}>
            <label>
              {reviewing && (
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={label}
                  disabled={!checked && selected.length >= selectionLimit}
                  onChange={() =>
                    setSelected((previous) =>
                      checked
                        ? previous.filter((id) => id !== device.deviceId)
                        : [...previous, device.deviceId],
                    )
                  }
                />
              )}
              <span>
                <strong>{label}</strong>
                <small>
                  {formatPlatform(device.platform)} · {source(device)}
                </small>
                <small>
                  {t('devices.inactive.last', { time: date.format(Date.parse(device.lastSeenAt)) })}
                </small>
                <small>
                  {t('devices.inactive.created', {
                    time: date.format(Date.parse(device.createdAt)),
                  })}
                </small>
              </span>
            </label>
            {outcome && (
              <strong>
                {outcome.status === 'revoked'
                  ? t('devices.inactive.revoked')
                  : outcome.status === 'skipped'
                    ? t('devices.inactive.skipped')
                    : t('devices.inactive.unknown')}
              </strong>
            )}
          </div>
        );
      })}
    </SettingsFormDialog>
  );
}
