import { useMemo, useState } from 'react';
import { t } from '../../i18n/locale.js';
import { Icon } from '../../ui/components.js';
import { SettingsFormDialog } from '../settings/settings-form-dialog.js';
import {
  compareProfile,
  identical,
  initialChoice,
  mergeProfile,
  type ProfileChange,
  type ProfileChoice,
} from './profile-comparison.js';
import './profile-merge.css';

function changeLabel(change: ProfileChange) {
  const { start, end } = change;
  if (start === end) return t('settings.profileMerge.addedAt', { line: start + 1 });
  if (end === start + 1) return t('settings.profileMerge.at', { line: start + 1 });
  return t('settings.profileMerge.through', { start: start + 1, end });
}

function Passage({ lines, insertion = false }: { lines: string[]; insertion?: boolean }) {
  if (!lines.length)
    return <em>{t(insertion ? 'settings.profileMerge.omit' : 'settings.profileMerge.removed')}</em>;
  if (lines.every((line) => !line))
    return <em>{t('settings.profileMerge.blank', { count: lines.length })}</em>;
  return (
    <pre dir="auto" tabIndex={0}>
      {lines.join('\n')}
    </pre>
  );
}

function Change({
  change,
  selected,
  onChoose,
}: {
  change: ProfileChange;
  selected: ProfileChoice | undefined;
  onChoose(choice: ProfileChoice): void;
}) {
  const label = changeLabel(change);
  return (
    <section className="profile-change" aria-label={label}>
      <div className="profile-change-heading">
        <strong>{label}</strong>
        {!selected && <span>{t('settings.profileMerge.pending')}</span>}
      </div>
      {change.original.length > 0 && (
        <details>
          <summary>{t('settings.profileMerge.original')}</summary>
          <Passage lines={change.original} />
        </details>
      )}
      {identical(change.draft, change.latest) ? (
        <div className="profile-choice">
          <span>{t('settings.profileMerge.same')}</span>
          <Passage lines={change.draft} />
        </div>
      ) : (
        <div className="profile-versions">
          {(['draft', 'latest'] as const).map((side) => (
            <div key={side} className="profile-choice" data-chosen={selected === side}>
              <button
                type="button"
                className={selected === side ? 'pill primary' : 'pill'}
                aria-pressed={selected === side}
                onClick={() => onChoose(side)}
              >
                {selected === side && <Icon name="check" />}
                {t(
                  side === 'draft' ? 'settings.profileMerge.mine' : 'settings.profileMerge.latest',
                )}
              </button>
              <Passage lines={change[side]} insertion={!change.original.length} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function ProfileMerge({
  title,
  original,
  draft,
  latest,
  limit,
  onApply,
  onCancel,
}: {
  title: string;
  original: string;
  draft: string;
  latest: string;
  limit: number;
  onApply(text: string): void;
  onCancel(): void;
}) {
  const plan = useMemo(() => compareProfile(original, draft, latest), [original, draft, latest]);
  const [choices, setChoices] = useState(() => plan.changes.map(initialChoice));
  const pending = choices.filter((choice) => !choice).length;
  const merged = mergeProfile(plan, choices);
  const over = merged !== undefined && merged.length > limit;
  return (
    <SettingsFormDialog
      className="profile-merge-dialog"
      title={t('settings.profileMerge.heading', { title })}
      description={t(
        plan.wholeDocument ? 'settings.profileMerge.whole' : 'settings.profileMerge.how',
      )}
      cancelLabel={t('settings.profileMerge.back')}
      onClose={onCancel}
      submitDisabled={merged === undefined || over}
      submitLabel={t('settings.profileMerge.apply')}
      onSubmit={() => {
        if (merged !== undefined && !over) onApply(merged);
      }}
    >
      {plan.changes.map((change, index) => (
        <Change
          key={index}
          change={change}
          selected={choices[index]}
          onChoose={(choice) =>
            setChoices((prev) => prev.map((old, i) => (i === index ? choice : old)))
          }
        />
      ))}
      {merged === undefined ? (
        <p role="status">{t('settings.profileMerge.unresolved', { count: pending })}</p>
      ) : (
        <section className="profile-merged">
          <div className="profile-change-heading">
            <strong>{t('settings.profileMerge.preview')}</strong>
            <span>
              {merged.length} / {limit}
            </span>
          </div>
          <p>{t('settings.profileMerge.previewNote')}</p>
          {over && (
            <p role="alert">{t('settings.profileMerge.limit', { count: merged.length, limit })}</p>
          )}
          {merged ? (
            <pre dir="auto" tabIndex={0}>
              {merged}
            </pre>
          ) : (
            <p role="status">{t('settings.profileMerge.empty')}</p>
          )}
        </section>
      )}
    </SettingsFormDialog>
  );
}
