import { useState } from 'react';
import { desktopIdentity } from '../../../host/account-client.js';
import { client } from '../../../host/chat-client.js';
import { desktopBridge } from '../../../host/desktop-bridge.js';
import { t } from '../../../i18n/locale.js';
import { LoadingLabel } from '../../../ui/loading.js';
import { SettingsFormDialog } from '../../settings/settings-form-dialog.js';
import { prepareSkillDocument } from './skill-draft.js';
import './skill-draft-dialog.css';

export function SkillDraftDialog({
  initialText,
  onClose,
  onCreated,
}: {
  initialText: string;
  onClose(): void;
  onCreated(name: string, enabled: boolean): void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState(initialText);
  const [preview, setPreview] = useState<{ name: string; text: string }>();
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (busy) return;
    setError('');
    if (!preview) {
      const result = prepareSkillDocument({ name, description, body });
      if (result.error) {
        setError(t(`desktop.skillDraft.invalid.${result.error}`));
        return;
      }
      setPreview(result);
      setCopied(false);
      return;
    }
    setBusy(true);
    try {
      const created = await client.createPersonalSkill(preview.name, preview.text);
      onCreated(created.name, created.enabled);
    } catch (failure) {
      setError(
        t(
          failure instanceof Error && failure.message === 'conflict'
            ? 'desktop.skillDraft.conflict'
            : 'desktop.skillDraft.failed',
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  async function copy(text: string) {
    setCopied(false);
    try {
      const bridge = desktopBridge();
      if (bridge)
        await bridge.postMessage({ method: 'copyText', identity: desktopIdentity(), text });
      else await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError(t('desktop.quotes.copyFailed'));
    }
  }
  return (
    <SettingsFormDialog
      key={preview ? 'preview' : 'edit'}
      className="skill-draft-dialog"
      title={t(preview ? 'desktop.skillDraft.previewTitle' : 'desktop.skillDraft.title')}
      description={t(preview ? 'desktop.skillDraft.scope' : 'desktop.skillDraft.help')}
      busy={busy}
      onSubmit={submit}
      onClose={() => {
        if (!busy) onClose();
      }}
      submitLabel={
        busy ? (
          <LoadingLabel>{t('settings.skills.working')}</LoadingLabel>
        ) : (
          t(preview ? 'desktop.skillDraft.create' : 'desktop.skillDraft.preview')
        )
      }
      leadingAction={
        preview && (
          <button
            type="button"
            disabled={busy}
            className="pill"
            onClick={() => {
              setPreview(undefined);
              setError('');
            }}
          >
            {t('desktop.skillDraft.edit')}
          </button>
        )
      }
    >
      {preview ? (
        <>
          <div className="skill-draft-file">
            <code>SKILL.md</code>
            <button
              type="button"
              disabled={busy}
              className="settings-row-action"
              onClick={() => void copy(preview.text)}
            >
              {t(copied ? 'desktop.quotes.messageCopied' : 'desktop.skillDraft.copy')}
            </button>
          </div>
          <pre tabIndex={0}>{preview.text}</pre>
        </>
      ) : (
        <>
          <label className="settings-form-field">
            {t('desktop.skillDraft.name')}
            <input
              className="settings-input"
              value={name}
              placeholder="meeting-notes"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
            />
          </label>
          <label className="settings-form-field">
            {t('desktop.skillDraft.description')}
            <input
              className="settings-input"
              maxLength={1024}
              value={description}
              placeholder={t('desktop.skillDraft.descriptionExample')}
              onChange={(event) => {
                setDescription(event.target.value);
                setError('');
              }}
            />
          </label>
          <label className="settings-form-field">
            {t('desktop.skillDraft.instructions')}
            <textarea
              rows={9}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                setError('');
              }}
            />
          </label>
        </>
      )}
      {error && (
        <p role="alert" className="runtime-error">
          {error}
        </p>
      )}
    </SettingsFormDialog>
  );
}
