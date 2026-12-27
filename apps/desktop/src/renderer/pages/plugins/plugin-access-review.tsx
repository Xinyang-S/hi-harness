import { Button } from '@heroui/react/button';
import { pluginAccess, type PluginAccess, type PluginAccessStatus } from '@hi-harness/client-sdk';
import type { PluginCatalogEntry, PluginView } from '@hi-harness/contracts';
import { localizePluginDisplay } from '@hi-harness/plugin-sdk/browser';
import { useMemo, useState } from 'react';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { UiSearchField } from '../../ui/ui-search-field.js';
import { UiSelect } from '../../ui/ui-select.js';
import { UiSwitch } from '../../ui/ui-switch.js';
import './plugin-access-review.css';

const statusLabels = {
  granted: 'plugins.access.granted',
  revoked: 'plugins.permissionRevoked',
  'declared-only': 'plugins.access.declared',
  'grant-only': 'plugins.access.grantOnly',
  package: 'plugins.access.package',
} as const satisfies Record<PluginAccessStatus, string>;
const sourceLabels = {
  npm: 'plugins.sourceNpm',
  bundled: 'plugins.sourceBundled',
  trial: 'plugins.sourceTrial',
} as const;

function explanation(permission: string) {
  const labels = {
    'hooks:listen': 'plugins.access.hooks',
    'tools:register': 'plugins.access.tools',
    'events:read': 'plugins.access.events',
    'channels:deliver': 'plugins.access.deliver',
    'channels:invoke': 'plugins.access.invoke',
    'channels:manage': 'plugins.access.manage',
    'channel:register': 'plugins.access.channel',
    'ideas:register': 'plugins.access.ideas',
    'http:register': 'plugins.access.http',
    'conversation:push': 'plugins.access.push',
    'prompt:transform': 'plugins.access.prompt',
    'storage:read': 'plugins.access.read',
    'storage:write': 'plugins.access.write',
    'storage:intercept': 'plugins.access.intercept',
    'secrets:manage': 'plugins.access.secrets',
  } as const;
  if (permission.startsWith('storage:intercept:'))
    return t('plugins.access.collection', {
      collection: permission.slice('storage:intercept:'.length),
    });
  return Object.hasOwn(labels, permission)
    ? t(labels[permission as keyof typeof labels])
    : permission;
}

type Props = {
  instances: readonly PluginView[];
  catalog: readonly PluginCatalogEntry[];
  busy: boolean;
  stateLabel(state: PluginView['state']): string;
  onRefresh(): void;
  onInspect(id: string): void;
};
export function PluginAccessReview(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="plugin-group settings-group ui-disclosure"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span className="plugin-group-title">{t('plugins.access.title')}</span>
      </summary>
      {open && <AccessList {...props} />}
    </details>
  );
}

function AccessList({ instances, catalog, busy, stateLabel, onRefresh, onInspect }: Props) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [enabled, setEnabled] = useState(false);
  const entries = useMemo(() => pluginAccess(instances), [instances]);
  const names = new Map(
    instances.map((item) => {
      const manifest = localizePluginDisplay(item.manifest, desktopLanguage());
      return [manifest.id, manifest.name ?? manifest.id];
    }),
  );
  const known = new Set(catalog.map((entry) => entry.manifest.id));
  const needle = search.trim().toLowerCase();
  const groups = new Map<string, PluginAccess[]>();
  const matched = new Set<string>();
  for (const entry of entries) {
    if (enabled && entry.state !== 'enabled') continue;
    if (filter !== 'all' && entry.status !== filter) continue;
    if (
      needle &&
      ![
        entry.permission,
        explanation(entry.permission),
        entry.packageName,
        entry.pluginId,
        names.get(entry.pluginId),
      ].some((value) => value?.toLowerCase().includes(needle))
    )
      continue;
    const items = groups.get(entry.permission) ?? [];
    items.push(entry);
    groups.set(entry.permission, items);
    matched.add(entry.pluginId);
  }
  return (
    <section className="plugin-access" aria-label={t('plugins.access.title')}>
      <p className="plugin-note">{t('plugins.access.note')}</p>
      <UiSearchField
        value={search}
        onChange={setSearch}
        placeholder={t('plugins.access.search')}
        ariaLabel={t('plugins.access.search')}
      />
      <div className="plugin-access-controls">
        <UiSelect
          label={t('plugins.access.status')}
          appearance="compact"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('plugins.access.all') },
            ...Object.entries(statusLabels).map(([value, label]) => ({ value, label: t(label) })),
          ]}
        />
        <UiSwitch checked={enabled} onClick={() => setEnabled(!enabled)} size="sm">
          {t('plugins.access.enabledOnly')}
        </UiSwitch>
      </div>
      <div className="plugin-access-controls">
        <small role="status">
          {groups.size
            ? t('plugins.access.count', { permissions: groups.size, plugins: matched.size })
            : t('plugins.access.empty')}
        </small>
        <Button size="sm" variant="ghost" onPress={onRefresh} isDisabled={busy}>
          {t('plugins.retryRefresh')}
        </Button>
      </div>
      {Array.from(groups, ([permission, items]) => (
        <details key={permission} className="plugin-access-group" open={groups.size <= 3}>
          <summary>
            {explanation(permission)} <small>({items.length})</small>
            <code>{permission}</code>
          </summary>
          <ul>
            {items.map((item) => {
              const id = item.pluginId;
              const name = names.get(id) ?? id;
              return (
                <li key={id}>
                  <div>
                    <strong>{name}</strong>
                    <small>
                      {name !== id && id + ' · '}
                      {item.version} · {t(sourceLabels[item.source])} · {stateLabel(item.state)}
                    </small>
                    {item.packageName && <code>{item.packageName}</code>}
                  </div>
                  <span>{t(statusLabels[item.status])}</span>
                  {known.has(id) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={busy}
                      aria-label={t('plugins.access.inspect', { name, permission })}
                      onPress={() => onInspect(id)}
                    >
                      {t('plugins.details')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </section>
  );
}
