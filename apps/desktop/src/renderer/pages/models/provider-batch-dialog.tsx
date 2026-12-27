import { useRef, useState } from 'react';
import { Checkbox } from '@heroui/react/checkbox';
import { Label } from '@heroui/react/label';
import { Input } from '@heroui/react/input';
import { TextArea } from '@heroui/react/textarea';
import type { RuntimeModelProtocol } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { UiSelect } from '../../ui/ui-select.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import { prepareProviderBatch } from './provider-batch.js';
import './provider-batch.css';

export function ProviderBatchDialog({
  protocols,
  onClose,
  onSaved,
}: {
  protocols: readonly RuntimeModelProtocol[];
  onClose(): void;
  onSaved(added: number, skipped: number): void;
}) {
  const [address, setAddress] = useState('');
  const [protocol, setProtocol] = useState(protocols[0]!);
  const [lines, setLines] = useState('');
  const [key, setKey] = useState('');
  const [review, setReview] = useState<ReturnType<typeof prepareProviderBatch>>();
  const [confirmKey, setConfirmKey] = useState(false);
  const [problem, setProblem] = useState<'refresh' | 'uncertain'>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const preview = review && !review.error ? review : undefined;
  const uncertain = problem === 'uncertain';
  const canSubmit =
    protocols.includes(protocol) &&
    !uncertain &&
    (preview
      ? preview.additions.length > 0 && (!key.trim() || confirmKey)
      : Boolean(address.trim() && lines.trim()));

  async function submit() {
    if (!canSubmit || lock.current) return;
    lock.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      if (!preview) {
        setConfirmKey(false);
        const models = await client.modelConfigurations();
        setReview(prepareProviderBatch(address, protocol, lines, key, models));
        return;
      }
      const receipt = await client.addProviderModels({
        baseUrl: preview.baseUrl,
        protocol: preview.protocol,
        models: preview.additions,
        ...(key.trim() && { apiKey: key.trim() }),
      });
      if (
        !Number.isSafeInteger(receipt.added) ||
        !Number.isSafeInteger(receipt.skipped) ||
        receipt.added < 0 ||
        receipt.skipped < 0 ||
        receipt.added + receipt.skipped !== preview.additions.length
      )
        throw new Error('Invalid model count');
      onSaved(receipt.added, receipt.skipped + preview.existing.length);
    } catch {
      setProblem(preview ? 'uncertain' : 'refresh');
    } finally {
      if (preview) setKey('');
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <SettingsFormDialog
      title={t(
        preview ? 'settings.modelSettings.batchReview' : 'settings.modelSettings.batchTitle',
      )}
      className="provider-model-batch"
      onClose={onClose}
      busy={busy}
      onSubmit={submit}
      submitDisabled={!canSubmit}
      cancelLabel={t(uncertain ? 'settings.modelSettings.batchClose' : 'desktop.action.cancel')}
      leadingAction={
        preview &&
        !uncertain && (
          <button
            type="button"
            className="pill"
            disabled={busy}
            onClick={() => setReview(undefined)}
          >
            {t('settings.App.back')}
          </button>
        )
      }
      submitLabel={
        preview
          ? t('settings.modelSettings.batchSave', { count: preview.additions.length })
          : t('settings.modelSettings.batchReview')
      }
    >
      {preview ? (
        <>
          <p className="batch-provider">
            <code dir="ltr">{preview.baseUrl}</code> · {preview.protocol}
          </p>
          {!uncertain && (
            <p>
              {t(
                key.trim()
                  ? 'settings.modelSettings.batchKeyInfo'
                  : 'settings.modelSettings.batchNoKey',
              )}
            </p>
          )}
          <section>
            <strong>
              {t('settings.modelSettings.batchNew', { count: preview.additions.length })}
            </strong>
            <ul>
              {preview.additions.map((item) => (
                <li key={item}>
                  <code dir="ltr">{item}</code>
                </li>
              ))}
            </ul>
          </section>
          {!!preview.existing.length && (
            <section>
              <strong>{t('settings.modelSettings.batchExisting')}</strong>
              <ul>
                {preview.existing.map((item) => (
                  <li key={item}>
                    <code dir="ltr">{item}</code>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!!preview.repeats && (
            <p>{t('settings.modelSettings.batchRepeated', { count: preview.repeats })}</p>
          )}
          {key.trim() && !uncertain && preview.additions.length > 0 && (
            <Checkbox isSelected={confirmKey} isDisabled={busy} onChange={setConfirmKey}>
              <Checkbox.Content className="batch-key-confirm">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label>{t('settings.modelSettings.batchKeyConfirm')}</Label>
              </Checkbox.Content>
            </Checkbox>
          )}
        </>
      ) : (
        <>
          <p>{t('settings.modelSettings.batchHint')}</p>
          <label className="settings-form-field">
            {t('settings.modelSettings.serviceUrl')}
            <Input
              variant="secondary"
              type="url"
              placeholder="https://example.com/v1"
              autoComplete="off"
              required
              value={address}
              disabled={busy}
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <UiSelect
            label={t('settings.modelSettings.protocol')}
            value={protocol}
            options={protocols.map((value) => ({ value, label: value }))}
            disabled={busy || protocols.length < 2}
            onChange={(value) => setProtocol(value as RuntimeModelProtocol)}
          />
          <label className="settings-form-field">
            {t('settings.modelSettings.batchKey')}
            <Input
              variant="secondary"
              type="password"
              autoComplete="new-password"
              value={key}
              disabled={busy}
              onChange={(event) => setKey(event.target.value)}
            />
          </label>
          <label className="settings-form-field">
            {t('settings.modelSettings.batchModels')}
            <TextArea
              variant="secondary"
              rows={5}
              value={lines}
              disabled={busy}
              spellCheck={false}
              onChange={(event) => setLines(event.target.value)}
              required
            />
          </label>
          {review?.error && <p role="alert">{t(review.error)}</p>}
        </>
      )}
      {problem && (
        <p role="alert">
          {t(
            uncertain
              ? 'settings.modelSettings.batchUnconfirmed'
              : 'settings.modelSettings.batchRefresh',
          )}
        </p>
      )}
    </SettingsFormDialog>
  );
}
