import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hhTheme } from '@hi-harness/design-tokens';
import { applyDesktopTheme } from './theme-style.js';

test('Windows sends the composed sidebar color once per change and keeps previews local', (t) => {
  const sent: unknown[] = [];
  const host = Object.assign(new EventTarget(), {
    postMessage({ action, id, value }: { action: string; id: string; value: string }) {
      sent.push({ action, value });
      host.dispatchEvent(new MessageEvent('message', { data: { id, value: null } }));
    },
  });
  const properties = new Map<string, string>();
  const style = {
    setProperty: (key: string, value: string) => properties.set(key, value),
    removeProperty: (key: string) => properties.delete(key),
    getPropertyValue: (key: string) => properties.get(key) ?? '',
  };
  const page = Object.assign(new EventTarget(), {
    __hhWindowsHost: true,
    chrome: { webview: host },
    getComputedStyle: () => style,
  });
  const root = {
    classList: { contains: () => false, toggle: () => {} },
    dataset: { theme: 'default' },
    style,
  };
  const doc = { defaultView: page, documentElement: root, body: {}, querySelector: () => null };
  Object.defineProperty(page, 'top', { value: page });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
  Object.defineProperty(globalThis, 'window', { value: page, configurable: true });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'window');
  });
  const theme = {
    ...hhTheme,
    colors: { ...hhTheme.colors, app: '#ffffff', navigation: '#00000080' },
  };
  applyDesktopTheme(theme, { ...doc } as unknown as Document);
  assert.deepEqual(sent, []);
  applyDesktopTheme(theme);
  applyDesktopTheme(theme);
  root.dataset.theme = 'dark';
  applyDesktopTheme(theme);
  assert.deepEqual(sent, [
    { action: 'setWindowTheme', value: '#7f7f7f' },
    { action: 'setWindowTheme', value: hhTheme.colors['navigation-dark'] },
  ]);
});
