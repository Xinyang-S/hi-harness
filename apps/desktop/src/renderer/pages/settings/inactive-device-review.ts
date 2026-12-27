import {
  isInactiveDevice,
  type DeviceGrantView,
  type InactiveDeviceReview,
} from '@hi-harness/contracts';

export type Age = InactiveDeviceReview['days'];
export type InactiveFilters = {
  days: Age;
  platform: DeviceGrantView['platform'] | 'all';
  source: DeviceGrantView['grantSource'] | 'all';
};
export type DeviceOutcome = {
  device: DeviceGrantView;
  status: 'revoked' | 'skipped' | 'unconfirmed';
};
export const selectionLimit = 20;

export function inactiveDevices(
  devices: readonly DeviceGrantView[],
  filters: InactiveFilters,
  now: number,
) {
  return devices
    .filter(
      (device) =>
        isInactiveDevice(device, filters.days, now) &&
        (filters.platform === 'all' || filters.platform === device.platform) &&
        (filters.source === 'all' || filters.source === device.grantSource),
    )
    .sort(
      (a, b) =>
        Date.parse(a.lastSeenAt) - Date.parse(b.lastSeenAt) || a.deviceId.localeCompare(b.deviceId),
    );
}

type Client = {
  listDevices(): Promise<{ items: readonly DeviceGrantView[] }>;
  revokeInactiveDevice(id: string, review: InactiveDeviceReview): Promise<{ revoked: boolean }>;
};

// Compare every identifying detail shown in the confirmation. A fresh grant
// with the same display name never inherits the old selection.
function sameDevice(a: DeviceGrantView, b: DeviceGrantView) {
  return (
    a.deviceId === b.deviceId &&
    a.createdAt === b.createdAt &&
    a.lastSeenAt === b.lastSeenAt &&
    a.platform === b.platform &&
    a.grantSource === b.grantSource &&
    a.deviceName === b.deviceName &&
    a.alias === b.alias &&
    a.deviceModel === b.deviceModel
  );
}

export async function revokeReviewedDevices(
  client: Client,
  selected: readonly DeviceGrantView[],
  days: Age,
) {
  if (
    !selected.length ||
    selected.length > selectionLimit ||
    new Set(selected.map((device) => device.deviceId)).size !== selected.length
  )
    throw new Error('Invalid device selection');
  const { items } = await client.listDevices();
  const current = new Map(items.map((device) => [device.deviceId, device]));
  const outcomes: DeviceOutcome[] = [];
  for (const device of selected) {
    const latest = current.get(device.deviceId);
    if (
      !latest ||
      !sameDevice(device, latest) ||
      !isInactiveDevice(latest, days, Date.now()) ||
      !isInactiveDevice(device, days, Date.now())
    ) {
      outcomes.push({ device, status: 'skipped' });
      continue;
    }
    try {
      const result = await client.revokeInactiveDevice(device.deviceId, {
        days,
        createdAt: device.createdAt,
        lastSeenAt: device.lastSeenAt,
      });
      outcomes.push({
        device,
        status:
          result?.revoked === true
            ? 'revoked'
            : result?.revoked === false
              ? 'skipped'
              : 'unconfirmed',
      });
    } catch {
      // A lost response can follow a successful revocation. Never retry automatically.
      outcomes.push({ device, status: 'unconfirmed' });
    }
  }
  return outcomes;
}
