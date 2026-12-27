import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultSchedule,
  nextThemeChange,
  scheduledMode,
  validSchedule,
  watchThemeSchedule,
} from './theme-schedule.js';

test('valid daily times are distinct whole minutes, including midnight', () => {
  for (const bad of [
    undefined,
    {},
    { light: 1, dark: 1 },
    { light: '60', dark: 10 },
    { light: 0, dark: 1440 },
    { light: -1, dark: 0 },
    { light: 1.2, dark: 2 },
  ])
    assert.equal(validSchedule(bad), false);
  assert.equal(validSchedule({ light: 1439, dark: 0 }), true);
});

test('mode changes include the start minute in both directions', () => {
  const at = (hour: number, minute: number) => new Date(2026, 0, 4, hour, minute, 59, 999);
  const reverse = { light: 19 * 60, dark: 7 * 60 };
  for (const [hour, minute, expect] of [
    [6, 59, 'dark'],
    [7, 0, 'light'],
    [18, 59, 'light'],
    [19, 0, 'dark'],
    [0, 0, 'dark'],
  ] as const) {
    assert.equal(scheduledMode(defaultSchedule, at(hour, minute)), expect);
    assert.notEqual(scheduledMode(reverse, at(hour, minute)), expect);
  }
  assert.deepEqual(nextThemeChange(defaultSchedule, at(20, 35)), {
    mode: 'light',
    at: new Date(2026, 0, 5, 7, 0),
  });
});

test('skipped and repeated wall times use the first real minute that changes mode', (t) => {
  const old = process.env.TZ;
  process.env.TZ = 'America/New_York';
  t.after(() => {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  });
  const spring = { light: 150, dark: 1170 };
  assert.deepEqual(nextThemeChange(spring, new Date('2026-03-08T06:55:37Z')), {
    mode: 'light',
    at: new Date('2026-03-08T07:00:00Z'),
  });
  const fall = { light: 90, dark: 1170 };
  assert.deepEqual(nextThemeChange(fall, new Date('2026-11-01T05:31:00Z')), {
    mode: 'dark',
    at: new Date('2026-11-01T06:00:00Z'),
  });
  assert.deepEqual(nextThemeChange(fall, new Date('2026-11-01T06:00:00Z')), {
    mode: 'light',
    at: new Date('2026-11-01T06:30:00Z'),
  });
});

function browser(
  t: test.TestContext,
  storage?:
    | Storage
    | { getItem(key: string): string | null; setItem(key: string, value: string): void },
) {
  const original = Object.getOwnPropertyDescriptors(globalThis);
  const globals = {
    window: Object.assign(new EventTarget(), { setTimeout, clearTimeout }),
    document: new EventTarget(),
    localStorage: storage,
  };
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    for (const key of Object.keys(globals)) {
      const old = original[key];
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
}

test('the watch follows minute boundaries, rechecks after sleep and is silent after release', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 1, 1, 6, 59, 59, 800) });
  browser(t);
  const seen: string[] = [];
  const release = watchThemeSchedule(defaultSchedule, () =>
    seen.push(scheduledMode(defaultSchedule)),
  );
  t.mock.timers.tick(199);
  assert.deepEqual(seen, []);
  t.mock.timers.tick(1);
  assert.deepEqual(seen, ['light']);
  t.mock.timers.setTime(new Date(2026, 1, 1, 21, 0).getTime());
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(seen, ['light', 'dark']);
  release();
  t.mock.timers.setTime(new Date(2026, 1, 2, 12, 0).getTime());
  t.mock.timers.tick(60_000);
  window.dispatchEvent(new Event('pageshow'));
  assert.deepEqual(seen, ['light', 'dark']);
});

test('a later wake on the same color refreshes the next switch date', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 2, 4, 12, 0) });
  browser(t);
  const days: string[] = [];
  const release = watchThemeSchedule(defaultSchedule, () => days.push(new Date().toDateString()));
  const wake = new Date(2026, 2, 6, 12, 0);
  t.mock.timers.setTime(wake.getTime());
  window.dispatchEvent(new Event('pageshow'));
  window.dispatchEvent(new Event('focus'));
  assert.deepEqual(days, [wake.toDateString()]);
  release();
});

test('schedule settings preserve legacy choices, reload other windows and reject failed writes', async (t) => {
  const key = 'hh.desktop.appearance';
  let stored = JSON.stringify({
    mode: 'system',
    legacyColors: { accent: 'blue', mainChatCardColor: '#ffcc00' },
  });
  let fail = false;
  browser(t, {
    getItem(name) {
      return name === key ? stored : null;
    },
    setItem(name, text) {
      assert.equal(name, key);
      if (fail) throw new Error('storage full');
      stored = text;
    },
  });
  const { appearance, updateAppearance } = await import('./preferences.js');
  assert.equal(appearance().mode, 'system');
  const schedule = { light: 450, dark: 1275 };
  updateAppearance({ mode: 'scheduled', schedule });
  assert.equal(JSON.parse(stored).legacyColors.accent, 'blue');
  const saved = stored;
  updateAppearance({ mode: 'dark' });
  assert.deepEqual(appearance().schedule, schedule);
  stored = saved;
  const storage = () => window.dispatchEvent(Object.assign(new Event('storage'), { key }));
  storage();
  assert.equal(appearance().mode, 'scheduled');
  assert.deepEqual(appearance().schedule, schedule);
  const previous = appearance();
  fail = true;
  assert.throws(() => updateAppearance({ mode: 'system' }), /storage full/);
  assert.equal(appearance(), previous);
  assert.throws(
    () => updateAppearance({ schedule: { light: 0, dark: 0 } }),
    /Invalid theme schedule/,
  );
  stored = JSON.stringify({
    mode: 'scheduled',
    schedule: { light: 720, dark: 720 },
    migrated: true,
  });
  storage();
  assert.equal(appearance().mode, 'light');
  assert.deepEqual(appearance().schedule, defaultSchedule);
});
