export type ThemeSchedule = { light: number; dark: number };
export const defaultSchedule: ThemeSchedule = { light: 7 * 60, dark: 19 * 60 };

function validMinute(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1440;
}

export function validSchedule(value: unknown): value is ThemeSchedule {
  return (
    !!value &&
    typeof value === 'object' &&
    'light' in value &&
    'dark' in value &&
    validMinute(value.light) &&
    validMinute(value.dark) &&
    value.light !== value.dark
  );
}

export function scheduledMode(schedule: ThemeSchedule, now = new Date()) {
  const minute = now.getHours() * 60 + now.getMinutes();
  const { light, dark } = schedule;
  const isLight =
    light < dark ? minute >= light && minute < dark : minute >= light || minute < dark;
  return isLight ? 'light' : 'dark';
}

const minuteMs = 60_000;

// Walk actual minutes to respect skipped and repeated local times.
export function nextThemeChange(schedule: ThemeSchedule, now = new Date()) {
  const current = scheduledMode(schedule, now);
  const minute = Math.floor(now.getTime() / minuteMs);
  for (let step = 1; step <= 48 * 60; step++) {
    const at = new Date((minute + step) * minuteMs);
    const mode = scheduledMode(schedule, at);
    if (mode !== current) return { at, mode } as const;
  }
}

export function watchThemeSchedule(schedule: ThemeSchedule, notify: () => void) {
  let timer: number | undefined;
  let current = scheduledMode(schedule);
  let day = new Date().toDateString();
  let offset = new Date().getTimezoneOffset();
  function check() {
    window.clearTimeout(timer);
    const now = new Date();
    const next = scheduledMode(schedule, now);
    const changed =
      next !== current || now.getTimezoneOffset() !== offset || now.toDateString() !== day;
    day = now.toDateString();
    current = next;
    offset = now.getTimezoneOffset();
    timer = window.setTimeout(check, minuteMs - (now.getTime() % minuteMs));
    if (changed) notify();
  }
  check();
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('focus', check);
    window.removeEventListener('pageshow', check);
    document.removeEventListener('visibilitychange', check);
  };
}
