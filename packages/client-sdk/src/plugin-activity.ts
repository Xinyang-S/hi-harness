import type { PluginDiagnosticsEvent, PluginView } from '@hi-harness/contracts';

type Event = PluginDiagnosticsEvent['event'];
type Code = NonNullable<PluginDiagnosticsEvent['code']>;
const events = {
  activate: true,
  disable: true,
  update: true,
  rollback: true,
  revoke: true,
  error: true,
} satisfies Record<Event, true>;
const codes = {
  incompatible_runtime: true,
  download_failed: true,
  activation_failed: true,
  invalid_package: true,
  conflict: true,
  restore_failed: true,
  hook_failed: true,
  resource_failed: true,
  cleanup_failed: true,
  check_failed: true,
  http_failed: true,
  tool_failed: true,
} satisfies Record<Code, true>;

export function isPluginFailureCode(value: unknown): value is Code {
  return typeof value === 'string' && Object.hasOwn(codes, value);
}

export type PluginActivityEntry = PluginDiagnosticsEvent & { pluginId: string };

// Keep this projection closed. Raw views also carry private configuration and error text.
export function pluginActivity(
  views: readonly PluginView[],
  filter: { pluginId?: string; event?: Event; code?: Code } = {},
) {
  const items: PluginActivityEntry[] = [];
  let unavailable = 0;
  let omitted = 0;
  for (const view of views) {
    const pluginId = view.manifest.id;
    if (filter.pluginId !== undefined && pluginId !== filter.pluginId) continue;
    const diagnostics = view.details?.diagnostics;
    if (
      typeof pluginId !== 'string' ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(pluginId) ||
      !Array.isArray(diagnostics)
    ) {
      unavailable++;
      continue;
    }
    // The host prepends entries, including events recorded in the same millisecond.
    omitted += Math.max(0, diagnostics.length - 20);
    for (const row of diagnostics.slice(0, 20) as PluginDiagnosticsEvent[]) {
      if (
        !row ||
        typeof row.event !== 'string' ||
        !Object.hasOwn(events, row.event) ||
        typeof row.at !== 'string' ||
        row.at.length !== 24 ||
        !Number.isFinite(Date.parse(row.at)) ||
        new Date(row.at).toISOString() !== row.at
      ) {
        omitted++;
        continue;
      }
      const { at, event } = row;
      const code = event === 'error' && isPluginFailureCode(row.code) ? row.code : undefined;
      if (filter.event && event !== filter.event) continue;
      if (filter.code && code !== filter.code) continue;
      items.push({ pluginId, at, event, ...(code && { code }) });
    }
  }
  items.sort((a, b) =>
    a.at === b.at ? a.pluginId.localeCompare(b.pluginId, 'en') : a.at < b.at ? 1 : -1,
  );
  return {
    items,
    unavailable,
    omitted,
    failures: items.filter((item) => item.event === 'error').length,
  };
}
