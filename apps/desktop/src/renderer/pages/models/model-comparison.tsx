import { useLayoutEffect, useRef, useState } from 'react';
import type { ChatProfile, RuntimeModelSelection } from '@hi-harness/contracts';
import { selectRuntimeModel } from '@hi-harness/contracts/model';
import { t } from '../../i18n/locale.js';
import {
  groupAntigravityModels,
  modelBaseKey,
  modelSelectionKey,
  modelSourceLabel,
} from './model-catalog.js';
import {
  groupModel,
  pickerSections,
  resolvePickerLevels,
  type PickerGroup,
} from './model-picker-groups.js';
import { runtimeLabel } from './model-picker-rail.js';
import type { Catalog } from './use-runtime-catalogs.js';
import './model-comparison.css';

export type ComparisonPin = {
  profileId: string;
  key: string;
  signature: string;
};

export function comparisonPin(
  row: PickerGroup & { profileId: string; key: string },
  profile: ChatProfile,
): ComparisonPin {
  return {
    profileId: row.profileId,
    key: row.key,
    signature: JSON.stringify([profile.hostId, profile.kind, profile.modelProtocols, row.models]),
  };
}

// Rebuild the group from the current allowed catalog, independent of search, favorites and tab.
export function resolveComparison(
  pin: ComparisonPin,
  profiles: readonly ChatProfile[],
  catalogs: ReadonlyMap<string, Catalog>,
) {
  const profile = profiles.find((p) => p.profileId === pin.profileId);
  const catalog = catalogs.get(pin.profileId);
  if (
    !profile ||
    profile.availability !== 'ready' ||
    !catalog ||
    catalog.profileId !== pin.profileId ||
    catalog.loading ||
    catalog.error
  )
    return;
  const sections = pickerSections(
    groupAntigravityModels(catalog.items, profile.kind),
    runtimeLabel(profile.kind),
  );
  for (const section of sections) {
    for (const group of section.groups) {
      const key = JSON.stringify([pin.profileId, section.id, group.id]);
      if (key !== pin.key) continue;
      const current = comparisonPin({ ...group, key, profileId: pin.profileId }, profile);
      if (current.signature === pin.signature) return { profile, group };
    }
  }
}

export function ComparisonHint({ name, remove }: { name: string | undefined; remove(): void }) {
  return (
    <div className="model-picker-levels model-comparison-hint" aria-live="polite">
      {name && (
        <button
          type="button"
          onClick={remove}
          aria-label={t('desktop.modelCompare.remove', { name })}
        >
          <span>{name}</span> ×
        </button>
      )}
      <span>{t(name ? 'desktop.modelCompare.second' : 'desktop.modelCompare.first')}</span>
    </div>
  );
}

type Props = {
  pins: ComparisonPin[];
  profiles: readonly ChatProfile[];
  catalogs: ReadonlyMap<string, Catalog>;
  profileId: string;
  selected: RuntimeModelSelection | undefined;
  busy: boolean;
  replace(pin: ComparisonPin): void;
  apply(profileId: string, model: RuntimeModelSelection): void;
};

function ComparisonColumn({
  entry,
  selected,
  busy,
  replace,
  apply,
}: {
  entry: ReturnType<typeof resolveComparison>;
  selected: RuntimeModelSelection | undefined;
  busy: boolean;
  replace(): void;
  apply: Props['apply'];
}) {
  const [levelKey, setLevelKey] = useState<string>();
  if (!entry)
    return (
      <div className="model-comparison-missing">
        <span role="status">{t('desktop.modelCompare.changed')}</span>
        <button type="button" onClick={replace}>
          {t('desktop.modelCompare.replace')}
        </button>
      </div>
    );
  const { profile, group } = entry;
  const levels = resolvePickerLevels(group, selected);
  const level = levelKey
    ? levels.find((item) => modelSelectionKey(item.model) === levelKey)
    : levels.find((item) => item.selected);
  const model =
    group.models.find((item) => level && modelBaseKey(item) === modelBaseKey(level.model)) ??
    groupModel(group, selected);
  const choice = level?.model ?? selectRuntimeModel(model);
  const current = selected && modelSelectionKey(choice) === modelSelectionKey(selected);
  const name = model.groupLabel || model.name;
  const action = t(
    current
      ? 'desktop.modelCompare.current'
      : levels.length && !level
        ? 'desktop.modelCompare.pickLevel'
        : 'desktop.modelCompare.use',
  );
  const source = [
    model.catalogSource?.label,
    modelSourceLabel(model),
    model.vendor || model.provider,
  ].filter(Boolean);
  return (
    <>
      <div className="model-comparison-header">
        <div>
          <strong>{name}</strong>
          <small>
            {runtimeLabel(profile.kind)} · {profile.profileId}
          </small>
        </div>
        <button
          type="button"
          onClick={replace}
          aria-label={t('desktop.modelCompare.remove', { name })}
        >
          {t('desktop.modelCompare.replace')}
        </button>
      </div>
      <div className="model-comparison-identity">
        <code>{model.id}</code>
        <span>{[...new Set(source)].join(' · ')}</span>
        {model.description && <small>{model.description}</small>}
      </div>
      <div
        className="model-comparison-efforts"
        role="group"
        aria-label={t('desktop.modelPicker.levels') + ' · ' + name}
      >
        {levels.length ? (
          levels.map((item) => (
            <button
              key={modelSelectionKey(item.model)}
              type="button"
              aria-pressed={item === level}
              disabled={busy || item.disabled}
              title={item.disabled ? item.tooltip : undefined}
              onClick={() => setLevelKey(modelSelectionKey(item.model))}
            >
              {item.label}
            </button>
          ))
        ) : (
          <span>{t('desktop.modelPicker.fixed')}</span>
        )}
      </div>
      <div className="model-comparison-facts">
        <small>{t('desktop.modelCompare.usage')}</small>
        {[model.budgetLabel, model.consumptionLabel].filter(Boolean).join(' · ') ||
          t('desktop.modelCompare.unknown')}
        <small>{t('desktop.modelCompare.protocols')}</small>
        {profile.modelProtocols?.join(' · ') || t('desktop.modelCompare.unknown')}
        {model.available === false && (
          <span role="status">{model.unavailableReason || t('desktop.chat.unavailable')}</span>
        )}
      </div>
      <button
        type="button"
        aria-label={action + ' · ' + name + ' · ' + profile.profileId}
        className="model-comparison-apply"
        disabled={
          busy ||
          current ||
          model.available === false ||
          !!level?.disabled ||
          (levels.length > 0 && !level)
        }
        onClick={() => apply(profile.profileId, choice)}
      >
        {action}
      </button>
    </>
  );
}

export function ModelComparison(props: Props) {
  const region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    region.current?.focus();
  }, []);
  return (
    <div
      className="model-comparison"
      role="region"
      ref={region}
      tabIndex={-1}
      aria-label={t('desktop.modelCompare.title')}
    >
      {props.pins.map((pin) => (
        <section key={pin.key} className="model-comparison-column">
          <ComparisonColumn
            entry={resolveComparison(pin, props.profiles, props.catalogs)}
            busy={props.busy}
            selected={pin.profileId === props.profileId ? props.selected : undefined}
            replace={() => props.replace(pin)}
            apply={props.apply}
          />
        </section>
      ))}
    </div>
  );
}
