import { TextArea } from '@heroui/react/textarea';
import { useMemo, useState } from 'react';
import type { PluginCatalogEntry, PluginView } from '@hi-harness/contracts';
import {
  parsePluginSnapshot,
  pluginInventory,
  type PluginDifference,
  type PluginPin,
} from '@hi-harness/client-sdk';
import { t } from '../../i18n/locale.js';
import { copyRequest } from '../chat/event-reference.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import './plugin-snapshot.css';

const labels = {
  missing: 'plugins.snapshot.missing',
  extra: 'plugins.snapshot.extra',
  changed: 'plugins.snapshot.changed',
  conflict: 'plugins.snapshot.conflict',
} as const;

function describe(pin: PluginPin) {
  return `${pin.packageName}@${pin.version} · ${pin.id} · ${t(pin.desiredEnabled ? 'plugins.snapshot.on' : 'plugins.snapshot.off')}`;
}

function Difference({ row }: { row: PluginDifference }) {
  const label =
    row.status === 'changed' && row.installed.version === row.expected.version
      ? 'plugins.snapshot.enabled'
      : row.status === 'changed' && row.installed.desiredEnabled === row.expected.desiredEnabled
        ? 'plugins.snapshot.version'
        : labels[row.status];
  return (
    <li>
      <strong>{t(label)}</strong>
      {'expected' in row && (
        <p>{t('plugins.snapshot.reference', { pin: describe(row.expected) })}</p>
      )}
      {'installed' in row && row.installed && (
        <p>{t('plugins.snapshot.current', { pin: describe(row.installed) })}</p>
      )}
      {row.status === 'conflict' && !row.installed && <p>{t('plugins.snapshot.occupied')}</p>}
    </li>
  );
}

export function PluginSnapshotDialog({
  catalog,
  instances,
  onClose,
}: {
  catalog: readonly PluginCatalogEntry[];
  instances: readonly PluginView[];
  onClose(): void;
}) {
  const inventory = useMemo(() => {
    try {
      return pluginInventory(catalog, instances);
    } catch {
      return undefined;
    }
  }, [catalog, instances]);
  const [text, setText] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  const result = useMemo(() => {
    if (!inventory || !submitted) return;
    try {
      return inventory.compare(parsePluginSnapshot(text));
    } catch {
      return undefined;
    }
  }, [inventory, submitted, text]);
  if (!inventory) {
    return (
      <SettingsFormDialog title={t('plugins.snapshot.open')} onClose={onClose}>
        <p role="alert">{t('plugins.snapshot.incomplete')}</p>
      </SettingsFormDialog>
    );
  }
  const { snapshot } = inventory;
  return (
    <SettingsFormDialog
      title={t('plugins.snapshot.open')}
      description={t('plugins.snapshot.description')}
      className="plugin-snapshot-dialog"
      onClose={onClose}
      onSubmit={() => setSubmitted(true)}
      cancelLabel={t('settings.form.close')}
      submitLabel={t('plugins.snapshot.compare')}
      submitDisabled={!text.trim() || submitted}
    >
      <div className="plugin-snapshot-local">
        <strong>{t('plugins.snapshot.localCount', { count: snapshot.count })}</strong>
        <button
          type="button"
          className="settings-row-action"
          disabled={copyState === 'copying'}
          onClick={async () => {
            setCopyState('copying');
            try {
              await copyRequest(JSON.stringify(snapshot));
              setCopyState('copied');
            } catch {
              setCopyState('error');
            }
          }}
        >
          {t('plugins.snapshot.copy')}
        </button>
      </div>
      {copyState === 'error' && <p role="alert">{t('plugins.snapshot.copyFailed')}</p>}
      {copyState === 'copied' && <p role="status">{t('plugins.snapshot.copied')}</p>}
      {snapshot.count > 0 && (
        <details>
          <summary>{t('plugins.snapshot.contents')}</summary>
          <ul>
            {snapshot.plugins.map((pin) => (
              <li key={pin.id}>{describe(pin)}</li>
            ))}
          </ul>
        </details>
      )}
      <label className="settings-form-field">
        {t('plugins.snapshot.input')}
        <TextArea
          variant="secondary"
          value={text}
          spellCheck={false}
          rows={3}
          placeholder={t('plugins.snapshot.placeholder')}
          onChange={(event) => {
            setText(event.target.value);
            setSubmitted(false);
            setCopyState('idle');
          }}
        />
      </label>
      {submitted && !result && <p role="alert">{t('plugins.snapshot.invalid')}</p>}
      {result && (
        <>
          <p role="status">
            {result.matches
              ? t('plugins.snapshot.matches')
              : t('plugins.snapshot.differences', { count: result.differences.length })}
          </p>
          {!result.matches && (
            <ul>
              {result.differences.map((row, i) => (
                <Difference key={i} row={row} />
              ))}
            </ul>
          )}
        </>
      )}
    </SettingsFormDialog>
  );
}
