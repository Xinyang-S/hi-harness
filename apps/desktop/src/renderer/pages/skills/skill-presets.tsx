import { useEffect, useState } from 'react';
import type { SkillSummary } from '@hi-harness/client-sdk';
import type { SkillPresetPreview, SkillPresetSummary } from '@hi-harness/contracts';
import { client } from '../../host/chat-client.js';
import { t } from '../../i18n/locale.js';
import { LoadingLabel } from '../../ui/loading.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import './skill-presets.css';

type Props = {
  disabled: boolean;
  sourceLabel(id: string): string;
  updateSkills(items: SkillSummary[]): void;
};

export function SkillPresets({ disabled, ...props }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="pill" type="button" disabled={disabled} onClick={() => setOpen(true)}>
        {t('skills.presets.open')}
      </button>
      {open && <PresetManager {...props} close={() => setOpen(false)} />}
    </>
  );
}

function PresetManager({
  close,
  sourceLabel,
  updateSkills,
}: Omit<Props, 'disabled'> & { close(): void }) {
  const [items, setItems] = useState<SkillPresetSummary[]>();
  const [review, setReview] = useState<SkillPresetPreview>();
  const [remove, setRemove] = useState<SkillPresetSummary>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [load, setLoad] = useState(0);
  useEffect(() => {
    let stale = false;
    // A different window may have changed the switches since this panel opened.
    void Promise.all([client.skillPresets(), client.skills()]).then(
      ([presets, skills]) => {
        if (stale) return;
        updateSkills(skills.items);
        setItems(presets.items);
      },
      () => !stale && setError(t('skills.presets.loadError')),
    );
    return () => {
      stale = true;
    };
  }, [load, updateSkills]);
  const trimmed = name.trim();
  const duplicate =
    !!trimmed && items?.some((item) => item.name.toLowerCase() === trimmed.toLowerCase());
  const full = !!items && items.length >= 12;

  function back() {
    setRemove(undefined);
    setReview(undefined);
    setError('');
    setNotice('');
  }

  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch {
      // Drop the old confirmation even when the write outcome is unknown.
      back();
      setError(failure);
      setItems(undefined);
      setLoad((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (review) {
      await run(async () => {
        const result = await client.applySkillPreset(review.preset.id, review.revision);
        if (result?.status !== 'ok') throw new Error('Unconfirmed preset');
        back();
        setItems(undefined);
        setLoad((value) => value + 1);
        setNotice(
          t('skills.presets.applied', { name: review.preset.name, count: review.changes.length }),
        );
      }, t('skills.presets.applyError'));
    } else if (remove) {
      await run(async () => {
        setItems((await client.removeSkillPreset(remove.id)).items);
        back();
        setNotice(t('skills.presets.removed', { name: remove.name }));
      }, t('skills.presets.updateError'));
    } else {
      await run(async () => {
        setItems((await client.saveSkillPreset(trimmed)).items);
        setName('');
        setNotice(t('skills.presets.saved', { name: trimmed }));
      }, t('skills.presets.saveError'));
    }
  }

  return (
    <SettingsFormDialog
      key={review ? 'review' : remove ? 'remove' : 'manage'}
      className="skill-presets"
      title={
        review
          ? t('skills.presets.reviewTitle', { name: review.preset.name })
          : remove
            ? t('skills.presets.removeTitle', { name: remove.name })
            : t('skills.presets.title')
      }
      description={
        review
          ? t('settings.skills.skillSettingsApplyToMain')
          : remove
            ? t('skills.presets.removeHint')
            : t('skills.presets.hint')
      }
      onClose={review || remove ? back : close}
      cancelLabel={review || remove ? t('settings.skills.cancel') : t('settings.form.close')}
      onSubmit={submit}
      busy={busy}
      submitDisabled={
        review ? !review.changes.length : remove ? false : !items || !trimmed || duplicate || full
      }
      submitLabel={
        busy ? (
          <LoadingLabel>{t('settings.skills.working')}</LoadingLabel>
        ) : review ? (
          t('skills.presets.apply', { count: review.changes.length })
        ) : remove ? (
          t('settings.skills.delete')
        ) : (
          t('skills.presets.save')
        )
      }
      {...(remove && { submitVariant: 'danger' as const })}
    >
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {review ? (
        <Review value={review} sourceLabel={sourceLabel} />
      ) : remove ? (
        <p>{t('skills.presets.stats', { enabled: remove.enabled, count: remove.count })}</p>
      ) : !items ? (
        error ? (
          <button
            type="button"
            className="pill"
            onClick={() => {
              setError('');
              setLoad((value) => value + 1);
            }}
          >
            {t('skills.presets.retry')}
          </button>
        ) : (
          <LoadingLabel>{t('settings.skills.loading')}</LoadingLabel>
        )
      ) : (
        <>
          <label className="settings-form-field">
            {t('skills.presets.name')}
            <input
              maxLength={48}
              value={name}
              disabled={busy || full}
              placeholder={t('skills.presets.placeholder')}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {full ? (
            <p>{t('skills.presets.full')}</p>
          ) : duplicate ? (
            <p role="alert">{t('skills.presets.duplicate')}</p>
          ) : null}
          {!items.length && (
            <p className="settings-form-description">{t('skills.presets.empty')}</p>
          )}
          {items.map((item) => (
            <div key={item.id} className="skill-preset-row">
              <div>
                <strong>{item.name}</strong>
                <small>
                  {t('skills.presets.stats', { enabled: item.enabled, count: item.count })} ·{' '}
                  {new Date(item.createdAt).toLocaleDateString()}
                </small>
                {item.excluded > 0 && (
                  <small>{t('skills.presets.excluded', { count: item.excluded })}</small>
                )}
              </div>
              <button
                className="pill"
                type="button"
                disabled={busy}
                aria-label={t('skills.presets.reviewTitle', { name: item.name })}
                onClick={() =>
                  void run(
                    async () => setReview(await client.previewSkillPreset(item.id)),
                    t('skills.presets.reviewError'),
                  )
                }
              >
                {t('skills.presets.review')}
              </button>
              <button
                className="pill"
                type="button"
                disabled={busy}
                aria-label={t('skills.presets.removeTitle', { name: item.name })}
                onClick={() => {
                  back();
                  setRemove(item);
                }}
              >
                {t('settings.skills.delete')}
              </button>
            </div>
          ))}
        </>
      )}
    </SettingsFormDialog>
  );
}

function Review({
  value,
  sourceLabel,
}: {
  value: SkillPresetPreview;
  sourceLabel: Props['sourceLabel'];
}) {
  const reason = {
    missing: t('skills.presets.missing'),
    changed: t('skills.presets.changed'),
    new: t('skills.presets.new'),
    unverified: t('skills.presets.unverified'),
    shared: t('skills.presets.shared'),
  };
  return (
    <>
      <p>
        {value.changes.length
          ? t('skills.presets.summary', {
              unchanged: value.unchanged,
              skipped: value.skipped.length,
            })
          : t('skills.presets.noChanges')}
      </p>
      {value.changes.map((item) => (
        <div className="skill-preset-row" key={item.name}>
          <div>
            <strong>{item.name}</strong>
            <small>{sourceLabel(item.source)}</small>
          </div>
          <strong>{item.enabled ? t('skills.presets.enable') : t('skills.presets.disable')}</strong>
        </div>
      ))}
      {value.skipped.length > 0 && (
        <details>
          <summary>{t('skills.presets.skipped', { count: value.skipped.length })}</summary>
          {value.skipped.map((item) => (
            <div className="skill-preset-row" key={item.name}>
              <div>
                <strong>{item.name}</strong>
                <small>
                  {item.previousSource && sourceLabel(item.previousSource) + ' → '}
                  {sourceLabel(item.source)}
                </small>
              </div>
              <span>{reason[item.reason]}</span>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
