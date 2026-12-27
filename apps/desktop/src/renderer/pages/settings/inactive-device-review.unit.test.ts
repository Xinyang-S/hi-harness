import assert from 'node:assert/strict';
import test from 'node:test';
import { inactiveDeviceReview, type DeviceGrantView } from '@hi-harness/contracts';
import { createDeviceClient } from '@hi-harness/client-sdk';
import {
  inactiveDevices,
  revokeReviewedDevices,
  selectionLimit,
} from './inactive-device-review.js';

const day = 86400000;
const now = Date.parse('2025-03-31T00:00:00.000Z');
function device(id: string, patch: Partial<DeviceGrantView> = {}): DeviceGrantView {
  return {
    deviceId: id,
    deviceName: 'Phone',
    grantSource: 'pairing',
    platform: 'ios',
    createdAt: new Date(now - 90 * day).toISOString(),
    lastSeenAt: new Date(now - 30 * day).toISOString(),
    ...patch,
  };
}

test('reviews use the inclusive activity boundary and exclude current, online and unknown dates', () => {
  const devices = [
    device('current', { current: true }),
    device('active', { online: true }),
    device('invalid', { lastSeenAt: 'invalid' }),
    device('too-new', { lastSeenAt: new Date(now - 30 * day + 1).toISOString() }),
    device('pair'),
    device('web', {
      platform: 'web',
      grantSource: 'password',
      lastSeenAt: new Date(now - 49 * day).toISOString(),
    }),
  ];
  const filters = { days: 30, platform: 'all', source: 'all' } as const;
  assert.deepEqual(
    inactiveDevices(devices, filters, now).map((item) => item.deviceId),
    ['web', 'pair'],
  );
  assert.deepEqual(
    inactiveDevices(devices, { ...filters, source: 'password' }, now).map((item) => item.deviceId),
    ['web'],
  );
  assert.deepEqual(
    inactiveDevices(devices, { ...filters, platform: 'ios' }, now).map((item) => item.deviceId),
    ['pair'],
  );
  assert.deepEqual(inactiveDevices(devices, { ...filters, days: 90 }, now), []);
});

test('only unchanged selected devices reach the guarded SDK route, with individual results', async () => {
  const selected = [
    'ok',
    'returned',
    'renamed',
    'missing',
    'uncertain',
    'race',
    'online',
    'current',
  ].map((id) => device(id));
  const latest = [
    device('ok'),
    device('returned', { lastSeenAt: new Date().toISOString() }),
    device('renamed', { alias: 'Updated' }),
    device('uncertain'),
    device('race'),
    device('online', { online: true }),
    device('current', { current: true }),
    device('other'),
  ];
  const requested: string[] = [];
  const client = createDeviceClient({
    request: async (path, method, body) => {
      if (path === '/v1/devices') return { items: latest };
      requested.push(path);
      assert.equal(method, 'POST');
      assert.deepEqual(inactiveDeviceReview.parse(body), {
        createdAt: device('ok').createdAt,
        lastSeenAt: device('ok').lastSeenAt,
        days: 30,
      });
      if (path.includes('uncertain')) throw new Error('Response lost');
      return { revoked: path.includes('/ok/') };
    },
  });
  const outcomes = await revokeReviewedDevices(client, selected, 30);
  assert.deepEqual(
    requested,
    ['ok', 'uncertain', 'race'].map((id) => '/v1/devices/' + id + '/revoke-inactive'),
  );
  assert.deepEqual(
    outcomes.map((item) => item.status),
    ['revoked', 'skipped', 'skipped', 'skipped', 'unconfirmed', 'skipped', 'skipped', 'skipped'],
  );
});

test('failed refresh, empty and oversized batches never call revoke', async () => {
  let writes = 0;
  const client = {
    listDevices: async () => {
      throw new Error('Offline');
    },
    revokeInactiveDevice: async () => {
      writes++;
      return { revoked: true };
    },
  };
  await assert.rejects(revokeReviewedDevices(client, [device('x')], 7), /Offline/);
  await assert.rejects(revokeReviewedDevices(client, [], 7), /Invalid/);
  await assert.rejects(revokeReviewedDevices(client, [device('x'), device('x')], 7), /Invalid/);
  await assert.rejects(
    revokeReviewedDevices(
      client,
      Array.from({ length: selectionLimit + 1 }, (_, i) => device(String(i))),
      7,
    ),
    /Invalid/,
  );
  assert.equal(writes, 0);
});
