import type { PluginView } from '@hi-harness/contracts';

export type PluginAccessStatus = 'granted' | 'revoked' | 'declared-only' | 'grant-only' | 'package';

export interface PluginAccess {
  permission: string;
  status: PluginAccessStatus;
  pluginId: string;
  version: string;
  source: 'bundled' | 'trial' | 'npm';
  packageName?: string;
  state: PluginView['state'];
}

const scoped = 'storage:intercept:';

/** Project just the selected assistant's registered plugins. Keep configuration, installation
 * targets, trial fingerprints, diagnostics and route paths out of this report. */
export function pluginAccess(views: readonly PluginView[]): PluginAccess[] {
  const rows: PluginAccess[] = [];
  for (const view of views) {
    const { manifest, details } = view;
    const source = view.developmentTrial ? 'trial' : view.packageName ? 'npm' : 'bundled';
    const capabilities = manifest.capabilities ?? [];
    const revoked = new Set(details?.revoked);
    const granted = new Set<string>();
    for (const permission of view.grants) {
      if (permission === 'storage:intercept') {
        for (const collection of view.storageCollections) granted.add(scoped + collection);
      } else granted.add(permission);
    }
    // Bundled plugin details mirror host grants. Only the manifest describes declared capabilities.
    const names = new Set<string>([
      ...capabilities,
      ...granted,
      ...revoked,
      ...(details?.permissions ?? []),
    ]);
    if ([...names].some((p) => p.startsWith(scoped))) names.delete('storage:intercept');
    for (const permission of names) {
      const isScoped = permission.startsWith(scoped);
      const declared = capabilities.some(
        (value) => value === (isScoped ? 'storage:intercept' : permission),
      );
      let status: PluginAccessStatus;
      if (revoked.has(permission)) status = 'revoked';
      // This checks package installation, and has no matching Runtime capability.
      else if (permission === 'channel:register') status = 'package';
      else if (!granted.has(permission)) status = 'declared-only';
      else status = declared ? 'granted' : 'grant-only';
      rows.push({
        permission,
        status,
        pluginId: manifest.id,
        version: manifest.version,
        source,
        ...(view.packageName ? { packageName: view.packageName } : {}),
        state: view.state,
      });
    }
  }
  return rows.sort(
    (a, b) =>
      a.permission.localeCompare(b.permission, 'en') || a.pluginId.localeCompare(b.pluginId, 'en'),
  );
}
