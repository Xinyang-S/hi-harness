import type { RuntimeModel, RuntimeModelSelection } from '@hi-harness/contracts';
import { selectRuntimeModel } from '@hi-harness/contracts/model';

/** Match the four identity fields validated by the Gateway, never the friendly name. */
export function modelIdentity(model: RuntimeModelSelection): string {
  return JSON.stringify([model.id, model.provider, model.configurationId, model.accountProviderId]);
}

export function catalogModel(items: readonly RuntimeModel[], selection?: RuntimeModelSelection) {
  if (!selection) return;
  const key = modelIdentity(selection);
  return items.find((item) => modelIdentity(item) === key);
}

export function modelLevels(model: RuntimeModel) {
  return [
    ...new Set(
      model.reasoningEfforts?.filter(
        (level) => level !== 'default' && /^[a-z][a-z0-9_-]{0,31}$/.test(level),
      ),
    ),
  ];
}

/** Omit the effort to follow the Runtime default, even if that default later changes. */
export function modelSelection(
  model: RuntimeModel,
  effort?: string,
): RuntimeModelSelection | undefined {
  if (effort === 'default') effort = undefined;
  if (model.available === false || (effort && !modelLevels(model).includes(effort))) return;
  return selectRuntimeModel({ ...model, reasoningEffort: effort });
}

export function modelMatches(model: RuntimeModel, filter: string) {
  const term = filter.trim().toLowerCase();
  return (
    !term ||
    [
      model.name,
      model.id,
      model.sourceName,
      model.catalogSource?.label,
      model.vendor,
      model.provider,
      model.configurationId,
      model.accountProviderId,
      model.description,
      model.levelLabel,
      ...(model.reasoningEfforts ?? []),
    ].some((label) => label?.toLowerCase().includes(term))
  );
}

export function chooseDraftModel(items: readonly RuntimeModel[], selected?: RuntimeModelSelection) {
  const model = selected
    ? catalogModel(items, selected)
    : (items.find((item) => item.isDefault && item.available !== false) ??
      items.find((item) => item.available !== false));
  if (!model) return;
  const selection = modelSelection(
    model,
    selected ? selected.reasoningEffort : model.reasoningEffort,
  );
  return selection && { model, selection };
}
