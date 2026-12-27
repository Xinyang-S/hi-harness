import assert from 'node:assert/strict';
import test from 'node:test';
import type { DeviceGrantView, MobileReminderSettings } from '@hi-harness/contracts';
import { previewMobileReminders } from './mobile-reminder-preview.js';

const settings: MobileReminderSettings = {
  speak: 'normal',
  progress: 'urgent',
  todo: 'off',
  delaySeconds: 15,
  deviceIds: ['one', 'two', 'legacy', 'waiting', 'gone', 'desktop'],
};
const phone: DeviceGrantView = {
  deviceId: 'one',
  platform: 'ios',
  deviceName: 'Work',
  grantSource: 'pairing',
  createdAt: '2026-12-01T00:00:00.000Z',
  lastSeenAt: '2026-12-01T00:00:00.000Z',
  mobilePushRegistered: true,
};
const devices: DeviceGrantView[] = [
  { ...phone, online: false, mobileReminderKinds: ['speak'] },
  { ...phone, deviceId: 'two', mobileReminderKinds: [] },
  { ...phone, deviceId: 'legacy', deviceName: 'Personal' },
  {
    ...phone,
    deviceId: 'waiting',
    deviceName: 'Spare',
    mobilePushRegistered: false,
    mobileReminderKinds: ['progress'],
  },
  { ...phone, deviceId: 'muted', deviceName: 'Old phone', mobileReminderKinds: ['speak'] },
  { ...phone, deviceId: 'desktop', platform: 'desktop' },
];

test('a selected registration is a target even when the phone last reported a muted or unknown preference', () => {
  const result = previewMobileReminders(settings, devices, true, false);
  assert.equal(result.state, 'ready');
  const [speak, progress, todo] = result.categories;
  assert.ok(speak && speak.timing === 'normal');
  assert.equal(speak.waitSeconds, 15);
  assert.equal(speak.targets, 3);
  assert.deepEqual([speak.allowed, speak.muted, speak.unknown], [1, 1, 1]);
  assert.deepEqual(
    speak.rows.map((row) => [row.label, row.preference]),
    [
      ['Work · one', 'allowed'],
      ['Work · two', 'muted'],
      ['Personal', 'unreported'],
      ['Spare', 'waiting'],
      ['Old phone', 'bellOff'],
    ],
  );
  assert.ok(progress && progress.timing === 'urgent');
  assert.equal(progress.waitSeconds, 0);
  assert.deepEqual([progress.allowed, progress.muted, progress.unknown], [0, 2, 1]);
  assert.deepEqual(todo, { kind: 'todo', timing: 'off' });
});

test('unsaved settings and incoming device changes are reflected without mutating the stored selection', () => {
  const before = structuredClone({ settings, devices });
  for (const delaySeconds of [5, 15, 30, 60] as const) {
    const result = previewMobileReminders(
      { ...settings, delaySeconds, deviceIds: ['waiting'] },
      devices,
      true,
      false,
    );
    assert.equal(result.state, 'ready');
    const first = result.categories[0];
    assert.ok(first && first.timing === 'normal');
    assert.equal(first.waitSeconds, delaySeconds);
    assert.equal(first.targets, 0);
  }
  const next = previewMobileReminders(
    settings,
    [{ ...phone, mobileReminderKinds: ['progress'] }],
    true,
    false,
  );
  assert.equal(next.state, 'ready');
  const progress = next.categories[1];
  assert.ok(progress && progress.timing === 'urgent');
  assert.equal(progress.allowed, 1);
  assert.deepEqual({ settings, devices }, before);
});

test('global pause, unavailable delivery, failed refresh and no iOS recipients never show routing estimates', () => {
  assert.deepEqual(previewMobileReminders({ ...settings, enabled: false }, devices, true, false), {
    state: 'disabled',
  });
  for (const available of [false, undefined]) {
    assert.deepEqual(previewMobileReminders(settings, devices, available, false), {
      state: 'unavailable',
    });
  }
  assert.deepEqual(previewMobileReminders(settings, devices, true, true), { state: 'stale' });
  assert.deepEqual(
    previewMobileReminders(settings, [{ ...phone, platform: 'android' }], true, false),
    { state: 'unpaired' },
  );
});
