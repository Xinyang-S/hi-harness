import { useEffect, useState } from 'react';
import type { RuntimeModelConfiguration, RuntimeModelReferences } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import './model-references-dialog.css';

function ModelReferences({ references }: { references: RuntimeModelReferences }) {
  const { total, conversations, outputReview, sidechatTitle, memoryGeneration, memoryGraph } =
    references;
  const more = total - conversations.length;
  return (
    <div className="model-references">
      {(outputReview || sidechatTitle || total > 0) && <p>{t('settings.modelRefs.blocked')}</p>}
      {outputReview && <p>{t('settings.modelRefs.review')}</p>}
      {sidechatTitle && <p>{t('settings.modelRefs.titleModel')}</p>}
      {total > 0 && (
        <section>
          <h3 className="settings-form-label">{t('settings.modelRefs.chats', { count: total })}</h3>
          <p className="settings-form-description">{t('settings.modelRefs.switch')}</p>
          <ul>
            {conversations.map((row) => (
              <li key={row.conversationId}>
                <bdi>{row.title || row.conversationId}</bdi>
                <span className="settings-form-description">
                  {[
                    row.purpose && t(`settings.modelRefs.${row.purpose}`),
                    row.archived && t('settings.modelRefs.archived'),
                    row.selected && t('settings.modelRefs.selected'),
                    row.unfinishedRuns > 0 &&
                      t('settings.modelRefs.unfinished', { count: row.unfinishedRuns }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
          {more > 0 && (
            <p className="settings-form-description">
              {t('settings.modelRefs.more', { count: more })}
            </p>
          )}
        </section>
      )}
      {(memoryGeneration || memoryGraph) && (
        <section>
          <h3 className="settings-form-label">{t('settings.modelRefs.memory')}</h3>
          {memoryGeneration && <p>{t('settings.memorySettings.memoryGenerationModel')}</p>}
          {memoryGraph && <p>{t('settings.memorySettings.extractionModel')}</p>}
          <p className="settings-form-description">{t('settings.modelRefs.advisory')}</p>
        </section>
      )}
      {!outputReview && !sidechatTitle && !total && !memoryGeneration && !memoryGraph && (
        <p>{t('settings.modelRefs.empty')}</p>
      )}
    </div>
  );
}

export function ModelReferencesDialog({
  item,
  mode,
  busy,
  onClose,
  remove,
}: {
  item: RuntimeModelConfiguration;
  mode: 'inspect' | 'delete';
  busy: boolean;
  onClose(stale: boolean): void;
  remove(item: RuntimeModelConfiguration): Promise<void>;
}) {
  const [references, setReferences] = useState<RuntimeModelReferences>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    client.modelConfigurationReferences(item.id).then(
      (result) => {
        if (active) setReferences(result);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [item.id, attempt]);
  const loading = !references && !failed;
  const stale =
    !!references &&
    (references.configurationId !== item.id || references.revision !== item.revision);
  const blocked =
    !!references && (references.sidechatTitle || references.outputReview || references.total > 0);
  const refresh = (
    <button
      type="button"
      className="pill"
      disabled={loading || busy || stale}
      onClick={() => {
        setReferences(undefined);
        setFailed(false);
        setAttempt((n) => n + 1);
      }}
    >
      {t('settings.modelRefs.refresh')}
    </button>
  );
  const content = loading ? (
    <LoadingLabel>{t('settings.modelRefs.loading')}</LoadingLabel>
  ) : stale ? (
    <p role="alert">{t('settings.modelRefs.stale')}</p>
  ) : !references ? (
    <p role="alert">{t('settings.modelRefs.unavailable')}</p>
  ) : (
    <ModelReferences references={references} />
  );
  const close = () => onClose(stale);
  if (mode === 'inspect')
    return (
      <SettingsFormDialog
        title={t('settings.modelRefs.heading', { name: item.name })}
        onClose={close}
        footerActions={refresh}
      >
        {content}
      </SettingsFormDialog>
    );
  return (
    <SettingsFormDialog
      className="model-delete-dialog"
      title={t('settings.modelSettings.confirmDeletion')}
      onClose={close}
      submitLabel={t('settings.modelSettings.delete')}
      leadingAction={refresh}
      busy={busy}
      submitDisabled={loading || stale || blocked}
      onSubmit={() => remove(item)}
    >
      <p>{t('settings.modelSettings.deleteNamedModel', { name: item.name })}</p>
      {content}
    </SettingsFormDialog>
  );
}
