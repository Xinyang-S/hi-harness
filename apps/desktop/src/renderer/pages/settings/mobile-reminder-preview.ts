import {
  mobileNoticeKinds,
  type DeviceGrantView,
  type MobileReminderSettings,
} from '@hi-harness/contracts';
import { labeledDevices } from './multi-device-labels.js';

type PhonePreference = 'bellOff' | 'waiting' | 'allowed' | 'muted' | 'unreported';

export function previewMobileReminders(
  settings: MobileReminderSettings,
  devices: readonly DeviceGrantView[],
  deliveryEnabled: boolean | undefined,
  refreshFailed: boolean,
) {
  if (settings.enabled === false) return { state: 'disabled' } as const;
  if (!deliveryEnabled) return { state: 'unavailable' } as const;
  if (refreshFailed) return { state: 'stale' } as const;
  const phones = labeledDevices(devices.filter((device) => device.platform === 'ios'));
  if (!phones.length) return { state: 'unpaired' } as const;
  const enabled = new Set(settings.deviceIds);
  return {
    state: 'ready',
    categories: mobileNoticeKinds.map((kind) => {
      const timing = settings[kind];
      if (timing === 'off') return { kind, timing } as const;
      // The host targets selected registrations. The push service checks the
      // phone's current choice after submission, even if its last report was muted.
      const rows = phones.map(({ label, device }) => {
        const preference: PhonePreference = !enabled.has(device.deviceId)
          ? 'bellOff'
          : !device.mobilePushRegistered
            ? 'waiting'
            : !device.mobileReminderKinds
              ? 'unreported'
              : device.mobileReminderKinds.includes(kind)
                ? 'allowed'
                : 'muted';
        return { id: device.deviceId, label, preference };
      });
      const count = (preference: PhonePreference) =>
        rows.filter((row) => row.preference === preference).length;
      const allowed = count('allowed'),
        muted = count('muted'),
        unknown = count('unreported');
      return {
        kind,
        timing,
        rows,
        targets: allowed + muted + unknown,
        allowed,
        muted,
        unknown,
        waitSeconds: timing === 'normal' ? settings.delaySeconds : 0,
      } as const;
    }),
  } as const;
}
