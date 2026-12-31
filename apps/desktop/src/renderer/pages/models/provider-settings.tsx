import { useState } from 'react';
import type {
  ChatProfile,
  ConfiguredModelProvider,
  ModelCatalogEntry,
  ModelProviderPreset,
} from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { FeedbackToast } from '../../ui/result-toast.js';
import { UiSwitch } from '../../ui/ui-switch.js';
import { SettingsFieldGroup } from '../settings/settings-field-group.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import { ModelCompatibilityBadges, protocolNames } from './model-compatibility-badges.js';
import { ProviderForm } from './provider-form.js';
import { modelEndpoints, modelFailure, providerInput, saveProvider } from './use-model-settings.js';
import './provider-settings.css';

export function ProviderSettings({
  providers,
  presets,
  profiles,
  grouped = false,
  onChanged,
}: {
  providers: readonly ConfiguredModelProvider[];
  presets: readonly ModelProviderPreset[];
  profiles: readonly ChatProfile[];
  grouped?: boolean;
  onChanged(): Promise<void>;
}) {
  const [editing, setEditing] = useState<{
    saved?: ConfiguredModelProvider;
    catalog?: readonly ModelCatalogEntry[];
  }>();
  const [removing, setRemoving] = useState<ConfiguredModelProvider>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function update(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      await onChanged();
    } catch (failure) {
      setError(modelFailure(failure));
    } finally {
      setBusy(false);
      setRemoving(undefined);
    }
  }
  const addButton = (
    <button type="button" disabled={busy} className="pill primary" onClick={() => setEditing({})}>
      {t('providers.add')}
    </button>
  );
  const body = (
    <>
      {!providers.length && <p>{t('providers.empty')}</p>}
      {providers.map((provider) => {
        const preset = presets.find((p) => p.id === provider.presetId);
        return (
          <article key={provider.id} className="provider-card">
            <div className="provider-line">
              <div>
                <strong>{provider.name}</strong>
                <p>
                  {provider.presetUnavailable
                    ? t('providers.missing')
                    : (preset?.name ?? t('providers.custom'))}
                </p>
              </div>
              {provider.hasApiKey && <small>{t('providers.savedKey')}</small>}
            </div>
            {provider.endpoints.map((e) => (
              <p key={e.protocol}>
                {protocolNames[e.protocol]} · {e.baseUrl}
              </p>
            ))}
            {provider.models.map((model) => (
              <div className="provider-line provider-child" key={model.id}>
                <div>
                  <strong>{model.name}</strong>
                  {model.name !== model.model && <small> · {model.model}</small>}
                  <ModelCompatibilityBadges
                    endpoints={modelEndpoints(provider, model)}
                    metadata={model.resolvedMetadata}
                    profiles={profiles}
                  />
                </div>
                <UiSwitch
                  checked={model.enabled}
                  disabled={busy}
                  aria-label={t('providers.enable', { model: model.name })}
                  onClick={() =>
                    update(async () => {
                      const input = providerInput(provider);
                      await saveProvider({
                        ...input,
                        models: input.models.map((m) =>
                          m.id === model.id ? { ...m, enabled: !model.enabled } : m,
                        ),
                      });
                    })
                  }
                />
              </div>
            ))}
            <div className="provider-actions">
              <button
                type="button"
                className="pill"
                disabled={busy}
                onClick={() =>
                  update(async () => {
                    const result = await client.discoverProviderCatalog({
                      providerConfigId: provider.id,
                      protocol: provider.preferredProtocol ?? provider.endpoints[0]!.protocol,
                    });
                    if (
                      result.revision !== undefined &&
                      result.revision !== provider.revision + 1
                    ) {
                      await onChanged();
                      throw new Error('conflict');
                    }
                    setEditing({
                      saved: { ...provider, revision: result.revision ?? provider.revision },
                      catalog: result.models,
                    });
                  })
                }
              >
                {t('providers.refresh')}
              </button>
              <button
                type="button"
                className="pill"
                disabled={busy}
                onClick={() => setEditing({ saved: provider })}
              >
                {t('providers.edit')}
              </button>
              <button
                type="button"
                className="pill"
                disabled={busy}
                onClick={() => setRemoving(provider)}
              >
                {t('settings.modelSettings.delete')}
              </button>
            </div>
          </article>
        );
      })}
      {editing && (
        <ProviderForm
          saved={editing.saved}
          presets={presets}
          initialCatalog={editing.catalog}
          onClose={() => setEditing(undefined)}
          onChanged={onChanged}
        />
      )}
      {removing && (
        <SettingsFormDialog
          title={t('settings.modelSettings.confirmDeletion')}
          onClose={() => setRemoving(undefined)}
          submitLabel={t('settings.modelSettings.delete')}
          submitVariant="danger"
          busy={busy}
          onSubmit={() =>
            update(async () => {
              await client.deleteConfiguredModelProvider(removing.id, removing.revision);
            })
          }
        >
          <p>{t('providers.confirm', { name: removing.name })}</p>
        </SettingsFormDialog>
      )}
      {error && <FeedbackToast tone="danger">{error}</FeedbackToast>}
    </>
  );
  if (grouped) {
    return (
      <SettingsFieldGroup
        title={t('providers.title')}
        cardClassName="settings-form-group provider-settings-card"
        headingInside
        actions={addButton}
      >
        {body}
      </SettingsFieldGroup>
    );
  }
  return (
    <section className="provider-section">
      <header className="provider-line">
        <h3>{t('providers.title')}</h3>
        {addButton}
      </header>
      {body}
    </section>
  );
}
