import { useSyncExternalStore } from 'react';

export const readingSizes = [14, 16, 18, 20, 22] as const;
export const readingSpacing = ['compact', 'normal', 'roomy'] as const;
export const readingWidths = ['focused', 'default', 'wide'] as const;
export type ChatReading = {
  size: (typeof readingSizes)[number];
  spacing: (typeof readingSpacing)[number];
  width: (typeof readingWidths)[number];
  wrap: boolean;
};
export const defaultReading: ChatReading = {
  size: 14,
  spacing: 'normal',
  width: 'default',
  wrap: false,
};
const key = 'hh.desktop.chatReading';
const change = 'hh-chat-reading-change';

export function parseReading(raw: string | null): ChatReading {
  try {
    const item = JSON.parse(raw ?? 'null');
    if (!item || typeof item !== 'object') return defaultReading;
    return {
      size: readingSizes.find((v) => v === item.size) ?? defaultReading.size,
      spacing: readingSpacing.find((v) => v === item.spacing) ?? defaultReading.spacing,
      width: readingWidths.find((v) => v === item.width) ?? defaultReading.width,
      wrap: item.wrap === true,
    };
  } catch {
    return defaultReading;
  }
}

export function readingAttributes(value: ChatReading) {
  return {
    ...(value.size !== defaultReading.size && { 'data-reading-size': value.size }),
    ...(value.spacing !== defaultReading.spacing && { 'data-reading-spacing': value.spacing }),
    ...(value.width !== defaultReading.width && { 'data-reading-width': value.width }),
    ...(value.wrap && { 'data-reading-wrap': '' }),
  };
}

export function sameReading(a: ChatReading, b: ChatReading) {
  return a.size === b.size && a.spacing === b.spacing && a.width === b.width && a.wrap === b.wrap;
}

function read() {
  try {
    return parseReading(localStorage.getItem(key));
  } catch {
    return defaultReading;
  }
}
// A streaming chat re-renders frequently. Read storage only when the preference changes.
let cached = read();
function publish(value: ChatReading) {
  cached = value;
  window.dispatchEvent(new Event(change));
}
globalThis.window?.addEventListener?.('storage', (event) => {
  if (event.key === key || event.key === null) publish(read());
});
function subscribe(notify: () => void) {
  window.addEventListener(change, notify);
  return () => window.removeEventListener(change, notify);
}
export function useChatReading() {
  return useSyncExternalStore(
    subscribe,
    () => cached,
    () => defaultReading,
  );
}

export function saveChatReading(value: ChatReading, expected: ChatReading) {
  try {
    const latest = parseReading(localStorage.getItem(key));
    if (!sameReading(latest, expected)) {
      publish(latest);
      return 'changed';
    }
    const clean = parseReading(JSON.stringify(value));
    if (sameReading(clean, defaultReading)) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(clean));
    publish(clean);
    return 'saved';
  } catch {
    return 'failed';
  }
}
