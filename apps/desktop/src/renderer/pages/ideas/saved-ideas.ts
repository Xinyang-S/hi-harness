import type { IdeaView } from '@hi-harness/contracts';

type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;

export function savedIdeasKey(scope: string) {
  return 'hh.savedIdeas.v1.' + scope;
}

export function canSaveIdea(idea: IdeaView) {
  // Field selections, connection shortcuts and external selectors cannot be replayed from an ID.
  return idea.placements.includes('ideas') && !idea.selector && !idea.form && !idea.action;
}

export function ideaIdentity(idea: Pick<IdeaView, 'pluginId' | 'id'>) {
  return JSON.stringify([idea.pluginId, idea.id]);
}

export function readSavedIdeas(storage: StoragePort, scope: string): string[] {
  const raw = storage.getItem(savedIdeasKey(scope));
  if (raw === null) return [];
  const entries: unknown = JSON.parse(raw);
  if (!Array.isArray(entries)) throw Error('Invalid saved ideas');
  const keys = new Set<string>();
  for (const pair of entries) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      pair.some((id) => typeof id !== 'string' || !id)
    )
      throw Error('Invalid saved idea');
    keys.add(JSON.stringify(pair));
  }
  return [...keys];
}

export function changeSavedIdea(
  storage: StoragePort,
  scope: string,
  idea: IdeaView,
  save: boolean,
) {
  if (!canSaveIdea(idea)) throw Error('Unsupported idea');
  const key = ideaIdentity(idea);
  // Re-read at click time to preserve changes made in a second window.
  const next = readSavedIdeas(storage, scope).filter((id) => id !== key);
  if (save) next.unshift(key);
  storage.setItem(savedIdeasKey(scope), JSON.stringify(next.map((id) => JSON.parse(id))));
  return next;
}

export function savedIdeaViews(keys: readonly string[], catalog: readonly IdeaView[]) {
  const active = new Map(catalog.filter(canSaveIdea).map((idea) => [ideaIdentity(idea), idea]));
  return keys.flatMap((key) => active.get(key) ?? []);
}
