import { Button } from '@heroui/react/button';
import { pluginActivity, type PluginActivityEntry } from '@hi-harness/client-sdk';
import type { PluginCatalogEntry, PluginView } from '@hi-harness/contracts';
import { localizePluginDisplay } from '@hi-harness/plugin-sdk/browser';
import { useMemo, useState } from 'react';
import { desktopIdentity } from '../../host/account-client.js';
import { desktopBridge } from '../../host/desktop-bridge.js';
import { desktopLanguage, t } from '../../i18n/locale.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { UiSelect } from '../../ui/ui-select.js';
import { diagnosticLabels, eventLabels } from './plugin-log-labels.js';
import './plugin-activity.css';

type Props = {
  instances: readonly PluginView[];
  catalog: readonly PluginCatalogEntry[];
  busy: boolean;
  stale: boolean;
  onInspect(id: string): void;
  onRefresh(): void;
};

const pageSize = 20;
const all = '*';

export function PluginActivity(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="plugin-group settings-group ui-disclosure"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <span className="plugin-group-title">{t('plugins.activity.title')}</span>
      </summary>
      {open && <ActivityList {...props} />}
    </details>
  );
}

function ActivityList({ instances, catalog, busy, stale, onInspect, onRefresh }: Props) {
  const [plugin, setPlugin] = useState(all);
  const [kind, setKind] = useState(all);
  const [failure, setFailure] = useState(all);
  const [page, setPage] = useState(0);
  const language = desktopLanguage();
  const names = new Map(
    instances.map(({ manifest }) => [
      manifest.id,
      localizePluginDisplay(manifest, language).name ?? manifest.id,
    ]),
  );
  const ids = [...names.keys()].sort();
  if (plugin !== all && !names.has(plugin)) ids.push(plugin);
  const known = new Set(catalog.map((entry) => entry.manifest.id));
  const activity = useMemo(
    () =>
      pluginActivity(instances, {
        ...(plugin !== all && { pluginId: plugin }),
        ...(kind !== all && { event: kind as PluginActivityEntry['event'] }),
        ...(kind === 'error' &&
          failure !== all && { code: failure as NonNullable<PluginActivityEntry['code']> }),
      }),
    [instances, plugin, kind, failure],
  );
  const { items, failures, unavailable, omitted } = activity;
  const current = Math.min(page, Math.max(0, Math.ceil(items.length / pageSize) - 1));
  const start = current * pageSize;
  const visible = items.slice(start, start + pageSize);
  const disabled = busy || stale;
  const preview = JSON.stringify(visible, null, 2);
  return (
    <section className="plugin-activity" aria-label={t('plugins.activity.title')}>
      <p className="plugin-note">{t('plugins.activity.note')}</p>
      <div className="plugin-activity-controls">
        <UiSelect
          label={t('plugins.activity.plugin')}
          appearance="compact"
          value={plugin}
          onChange={(value) => {
            setPlugin(value);
            setPage(0);
          }}
          options={[
            { value: all, label: t('plugins.activity.allPlugins') },
            ...ids.map((id) => ({ value: id, label: id, detail: names.get(id) ?? id })),
          ]}
        />
        <UiSelect
          label={t('plugins.activity.event')}
          appearance="compact"
          value={kind}
          onChange={(value) => {
            setKind(value);
            setFailure(all);
            setPage(0);
          }}
          options={[
            { value: all, label: t('plugins.activity.allEvents') },
            ...Object.entries(eventLabels).map(([value, label]) => ({ value, label: t(label) })),
          ]}
        />
        {kind === 'error' && (
          <UiSelect
            label={t('plugins.activity.failure')}
            appearance="compact"
            value={failure}
            onChange={(value) => {
              setFailure(value);
              setPage(0);
            }}
            options={[
              { value: all, label: t('plugins.activity.allFailures') },
              ...Object.entries(diagnosticLabels).map(([value, label]) => ({
                value,
                label: t(label),
                detail: value,
              })),
            ]}
          />
        )}
      </div>
      <div className="plugin-activity-actions">
        <span role="status">
          {items.length
            ? t('plugins.activity.count', {
                first: start + 1,
                last: start + visible.length,
                total: items.length,
                failures,
              })
            : t('plugins.activity.empty')}
        </span>
        <Button
          size="sm"
          variant="secondary"
          isDisabled={busy}
          onPress={() => {
            setPage(0);
            onRefresh();
          }}
        >
          {t('plugins.retryRefresh')}
        </Button>
      </div>
      {stale && <p role="alert">{t('plugins.refreshError')}</p>}
      {!!(unavailable || omitted) && (
        <p className="plugin-note">{t('plugins.activity.partial', { unavailable, omitted })}</p>
      )}
      {visible.length > 0 && (
        <>
          {items.length > pageSize && (
            <div className="plugin-activity-actions">
              <Button
                size="sm"
                variant="secondary"
                isDisabled={!current}
                onPress={() => setPage(current - 1)}
              >
                {t('plugins.activity.previous')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                isDisabled={start + visible.length >= items.length}
                onPress={() => setPage(current + 1)}
              >
                {t('plugins.activity.next')}
              </Button>
            </div>
          )}
          <ActivityCopy key={preview} text={preview} disabled={disabled} />
          <ol>
            {visible.map(({ pluginId, at, event, code }, index) => (
              <li key={index}>
                <div>
                  <time dateTime={at}>{new Date(at).toLocaleString(language)}</time>
                  <strong className={event === 'error' ? 'plugin-activity-error' : undefined}>
                    {t(code ? diagnosticLabels[code] : eventLabels[event])}
                  </strong>
                  {code && <code>{code}</code>}
                </div>
                <div>
                  <span>{names.get(pluginId)}</span>
                  {names.get(pluginId) !== pluginId && <code>{pluginId}</code>}
                  {known.has(pluginId) && (
                    <button
                      type="button"
                      className="settings-row-action"
                      disabled={disabled}
                      aria-label={t('plugins.inspect', { name: names.get(pluginId) ?? pluginId })}
                      onClick={() => onInspect(pluginId)}
                    >
                      {t('plugins.details')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function ActivityCopy({ text, disabled }: { text: string; disabled: boolean }) {
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState<boolean>();
  async function copy() {
    setCopying(true);
    setCopied(undefined);
    try {
      const bridge = desktopBridge();
      if (bridge)
        await bridge.postMessage({ method: 'copyText', text, identity: desktopIdentity() });
      else await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    } finally {
      setCopying(false);
    }
  }
  return (
    <details>
      <summary>{t('plugins.activity.preview')}</summary>
      <pre tabIndex={0}>{text}</pre>
      <Button
        size="sm"
        variant="secondary"
        isDisabled={disabled || copying}
        onPress={() => void copy()}
      >
        {t('plugins.activity.copy')}
      </Button>
      {copied !== undefined && (
        <FeedbackToast tone={copied ? 'default' : 'danger'} onDismiss={() => setCopied(undefined)}>
          {t(copied ? 'plugins.activity.copied' : 'desktop.decisionRequest.copyFailed')}
        </FeedbackToast>
      )}
    </details>
  );
}
