import { z } from 'zod';
import type { DeviceGrantView } from './identity.js';

export const inactiveDeviceReview = z.strictObject({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
});
export type InactiveDeviceReview = z.infer<typeof inactiveDeviceReview>;

export function isInactiveDevice(
  device: Pick<DeviceGrantView, 'current' | 'online' | 'createdAt' | 'lastSeenAt'>,
  days: InactiveDeviceReview['days'],
  now: number,
) {
  const created = Date.parse(device.createdAt);
  const last = Date.parse(device.lastSeenAt);
  return !device.current && !device.online && created <= last && last <= now - days * 86_400_000;
}
