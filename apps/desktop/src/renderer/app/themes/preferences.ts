import { useSyncExternalStore } from 'react';
import { defaultSchedule, validSchedule, type ThemeSchedule } from './theme-schedule.js';
export const desktopAccents = {
  theme: ['blue', 'hh-primary-foreground'],
  default: ['black', 'white'],
  blue: ['desktop-preset-blue', 'snow'],
  green: ['success', 'success-foreground'],
  amber: ['warning', 'warning-foreground'],
  red: ['danger', 'danger-foreground'],
} as const;
export type DesktopAccent = keyof typeof desktopAccents;
export const desktopAccentChoices = Object.keys(desktopAccents) as DesktopAccent[];

export function desktopAccent(value: string | null | undefined): DesktopAccent {
  return desktopAccentChoices.find((choice) => choice === value) ?? 'theme';
}

export interface AppearancePreferences {
  mode: 'light' | 'dark' | 'system' | 'scheduled';
  schedule: ThemeSchedule;
  legacyColors?: { accent: DesktopAccent; mainChatCardColor: string } | undefined;
}
const key = 'hh.desktop.appearance';
const change = 'hh-appearance-change';
const media = globalThis.window?.matchMedia?.('(prefers-color-scheme: dark)');
export function systemMode() {
  return media?.matches ? 'dark' : 'light';
}
media?.addEventListener('change', () => {
  window.dispatchEvent(new Event(change));
});
function read(): AppearancePreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null') ?? {};
    const rawMode = stored.mode ?? localStorage.getItem('hh.desktop.color-mode');
    const schedule = validSchedule(stored.schedule)
      ? { light: stored.schedule.light, dark: stored.schedule.dark }
      : undefined;
    const mode =
      rawMode === 'dark' || rawMode === 'system' || (rawMode === 'scheduled' && schedule)
        ? rawMode
        : 'light';
    if (stored.migrated && !stored.legacyColors)
      return { mode, schedule: schedule ?? defaultSchedule };
    const card =
      stored.legacyColors?.mainChatCardColor ?? localStorage.getItem('hh.mainChatCardColor');
    const accent = desktopAccent(
      stored.legacyColors?.accent ?? localStorage.getItem('hh.desktop.accent'),
    );
    const mainChatCardColor = card && /^#[a-f0-9]{6}$/i.test(card) ? card.toLowerCase() : 'default';
    return {
      mode,
      schedule: schedule ?? defaultSchedule,
      legacyColors:
        accent !== 'theme' || mainChatCardColor !== 'default'
          ? { accent, mainChatCardColor }
          : undefined,
    };
  } catch {
    return {
      mode: 'light',
      schedule: defaultSchedule,
    };
  }
}
let preferences: AppearancePreferences =
  typeof window === 'undefined' ? { mode: 'light', schedule: defaultSchedule } : read();
export function appearance() {
  return preferences;
}
export function updateAppearance(patch: Partial<AppearancePreferences>) {
  const next = { ...preferences, ...patch };
  if (!validSchedule(next.schedule)) throw new Error('Invalid theme schedule');
  localStorage.setItem(
    key,
    JSON.stringify({
      mode: next.mode,
      schedule: next.schedule,
      legacyColors: next.legacyColors,
      migrated: true,
    }),
  );
  preferences = next;
  window.dispatchEvent(new Event(change));
}
export function subscribeAppearance(listener: () => void) {
  window.addEventListener(change, listener);
  return () => window.removeEventListener(change, listener);
}
export function useAppearance() {
  return useSyncExternalStore(subscribeAppearance, appearance);
}
globalThis.window?.addEventListener?.('storage', (event) => {
  if (event.key === key || !event.key) {
    preferences = read();
    window.dispatchEvent(new Event(change));
  }
});
