import { pluginPackageSpec } from '@hi-harness/contracts/plugin';
import type { PluginCatalogEntry, PluginView } from '@hi-harness/contracts';

const format = 'hi-harness/npm-plugins/v1';
export const pluginSnapshotLimit = 512 * 1024;

export interface PluginPin {
  id: string;
  packageName: string;
  version: string;
  desiredEnabled: boolean;
}

export interface PluginSnapshot {
  format: typeof format;
  count: number;
  plugins: readonly PluginPin[];
}

export type PluginDifference =
  | { status: 'missing'; expected: PluginPin }
  | { status: 'extra'; installed: PluginPin }
  | { status: 'conflict'; expected: PluginPin; installed?: PluginPin }
  | { status: 'changed'; expected: PluginPin; installed: PluginPin };

function valid(value: unknown): value is PluginSnapshot {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false;
  const snapshot = value as Partial<PluginSnapshot>;
  if (
    snapshot.format !== format ||
    !Array.isArray(snapshot.plugins) ||
    snapshot.count !== snapshot.plugins.length ||
    snapshot.plugins.length > 1024
  )
    return false;
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const pin of snapshot.plugins) {
    if (!pin || typeof pin !== 'object' || Object.keys(pin).length !== 4) return false;
    const { id, packageName, version, desiredEnabled } = pin;
    if (
      typeof id !== 'string' ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(id) ||
      typeof packageName !== 'string' ||
      typeof version !== 'string' ||
      typeof desiredEnabled !== 'boolean' ||
      ids.has(id) ||
      names.has(packageName)
    )
      return false;
    const spec = pluginPackageSpec(packageName + '@' + version);
    if (!spec || spec.name !== packageName || spec.version !== version) return false;
    ids.add(id);
    names.add(packageName);
  }
  return true;
}

export function parsePluginSnapshot(text: string): PluginSnapshot {
  if (text.length <= pluginSnapshotLimit) {
    try {
      const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
      if (valid(value)) return value;
    } catch {
      // Pasted text can contain private settings. Do not echo the parser's excerpt.
    }
  }
  throw new Error('Invalid or incomplete plugin snapshot');
}

/** Cross-check the catalog with the assistant's instances before exporting.
 * A temporary local trial can have an npm name but is never a portable install. */
export function pluginInventory(
  catalog: readonly PluginCatalogEntry[],
  instances: readonly PluginView[],
) {
  const incomplete = () =>
    new Error('Plugin inventory is incomplete or changed. Refresh and try again.');
  const entries = new Map(catalog.map((item) => [item.manifest.id, item]));
  const ids = new Set<string>();
  const plugins: PluginPin[] = [];
  if (entries.size !== catalog.length) throw incomplete();
  for (const item of instances) {
    const { id, version } = item.manifest;
    const { packageName, desiredEnabled } = item;
    if (ids.has(id)) throw incomplete();
    ids.add(id);
    if (item.developmentTrial || (!packageName && !item.removable)) continue;
    const entry = entries.get(id);
    if (
      !packageName ||
      !item.removable ||
      !entry?.removable ||
      entry.packageName !== packageName ||
      entry.manifest.version !== version
    )
      throw incomplete();
    plugins.push({ id, packageName, version, desiredEnabled });
  }
  if (catalog.filter((item) => item.packageName || item.removable).length !== plugins.length)
    throw incomplete();
  plugins.sort((a, b) =>
    a.packageName < b.packageName ? -1 : a.packageName > b.packageName ? 1 : 0,
  );
  const snapshot: PluginSnapshot = { format, count: plugins.length, plugins };
  if (!valid(snapshot)) throw incomplete();

  const names = new Map(plugins.map((pin) => [pin.packageName, pin]));
  const installedIds = new Map(plugins.map((pin) => [pin.id, pin]));
  function compare(reference: PluginSnapshot) {
    if (!valid(reference)) throw new Error('Invalid or incomplete plugin snapshot');
    const differences: PluginDifference[] = [];
    const expectedNames = new Set<string>();
    const expectedIds = new Set<string>();
    for (const expected of reference.plugins) {
      expectedNames.add(expected.packageName);
      expectedIds.add(expected.id);
      const installed = names.get(expected.packageName);
      if (!installed) {
        if (entries.has(expected.id) || ids.has(expected.id)) {
          const occupant = installedIds.get(expected.id);
          differences.push({
            status: 'conflict',
            expected,
            ...(occupant && { installed: occupant }),
          });
        } else differences.push({ status: 'missing', expected });
      } else if (installed.id !== expected.id) {
        differences.push({ status: 'conflict', expected, installed });
      } else if (
        installed.version !== expected.version ||
        installed.desiredEnabled !== expected.desiredEnabled
      ) {
        differences.push({ status: 'changed', expected, installed });
      }
    }
    for (const installed of plugins)
      if (!expectedNames.has(installed.packageName) && !expectedIds.has(installed.id))
        differences.push({ status: 'extra', installed });
    return {
      matches: !differences.length,
      expectedCount: reference.count,
      installedCount: snapshot.count,
      differences,
    };
  }
  return { snapshot, compare };
}
