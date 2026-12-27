import type { ThemePreferences, ThemePluginManifest } from '@hi-harness/contracts';
import { singleMode, type Mode } from './theme.js';

type Palette = NonNullable<ThemePreferences['palette']>;
type Colors = NonNullable<NonNullable<ThemePluginManifest[Mode]>['colors']>;

export const palettes = {
  paper: {
    light: {
      background: '#ffffff',
      sidebar: '#f5f5f4',
      foreground: '#262626',
      assistantBubble: '#00000000',
      userBubble: '#eeeeef',
      accent: '#434349',
      muted: '#61616a',
    },
    dark: {
      background: '#141415',
      sidebar: '#1e1e20',
      foreground: '#eeeeef',
      assistantBubble: '#00000000',
      userBubble: '#303034',
      accent: '#d4d4da',
      muted: '#b6b6bd',
    },
  },
  sand: {
    light: {
      background: '#fffbf4',
      sidebar: '#f5eee3',
      foreground: '#3d3028',
      assistantBubble: '#f5eee3',
      userBubble: '#fae4cc',
      accent: '#913f1b',
      muted: '#726050',
    },
    dark: {
      background: '#201b19',
      sidebar: '#2a231f',
      foreground: '#f6e7d6',
      assistantBubble: '#312824',
      userBubble: '#493127',
      accent: '#ffb787',
      muted: '#ccb9ad',
    },
  },
  mist: {
    light: {
      background: '#f7fbfd',
      sidebar: '#e9f2f5',
      foreground: '#20363e',
      assistantBubble: '#eaf3f6',
      userBubble: '#d4edee',
      accent: '#096568',
      muted: '#4c646c',
    },
    dark: {
      background: '#131e23',
      sidebar: '#1c292f',
      foreground: '#e1f2f5',
      assistantBubble: '#203139',
      userBubble: '#1b4043',
      accent: '#87dfda',
      muted: '#abc2c8',
    },
  },
} satisfies Record<Palette, Record<Mode, Colors>>;

// Materialize on display and export only. Restoring the theme recovers its exact
// color tokens, including custom ones which would otherwise outrank the preset.
export function paletteTheme(theme: ThemePluginManifest, palette?: Palette): ThemePluginManifest {
  if (!palette) return theme;
  const result = { ...theme };
  const only = singleMode(theme);
  for (const mode of ['light', 'dark'] as const) {
    if (only && only !== mode) continue;
    const variant = theme[mode];
    const colors = { ...variant?.colors, ...palettes[palette][mode] };
    const tokens = variant?.tokens;
    result[mode] = { ...variant, colors };
    if (!tokens?.colors) continue;
    const remaining = { ...tokens.colors };
    const suffix = mode === 'dark' ? '-dark' : '';
    for (const key of ['app', 'navigation', 'ink', 'bubble', 'user'])
      delete remaining[key + suffix];
    for (const key of [
      'blue',
      'muted',
      'hh-primary-background',
      'hh-primary-foreground',
      'hh-primary-border',
    ])
      delete remaining[key];
    result[mode].tokens = { ...tokens, colors: remaining };
  }
  return result;
}
