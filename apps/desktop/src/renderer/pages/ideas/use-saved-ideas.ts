import { useEffect, useState } from 'react';
import type { IdeaView } from '@hi-harness/contracts';
import {
  canSaveIdea,
  changeSavedIdea,
  ideaIdentity,
  readSavedIdeas,
  savedIdeaViews,
  savedIdeasKey,
} from './saved-ideas.js';

export interface SaveIdeaControl {
  saved: boolean;
  failed: boolean;
  toggle(): void;
}

export function useSavedIdeas(scope: string, catalog: readonly IdeaView[]) {
  const [state, setState] = useState<{ scope: string; keys: string[]; failed?: string }>();
  useEffect(() => {
    function load() {
      try {
        setState({ scope, keys: readSavedIdeas(window.localStorage, scope) });
      } catch {
        setState({ scope, keys: [] });
      }
    }
    load();
    function sync(event: StorageEvent) {
      if (event.key === null || event.key === savedIdeasKey(scope)) load();
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [scope]);

  const current = state?.scope === scope ? state : undefined;
  const keys = current?.keys ?? [];
  function control(idea: IdeaView): SaveIdeaControl | undefined {
    if (!canSaveIdea(idea)) return;
    const key = ideaIdentity(idea),
      saved = keys.includes(key);
    return {
      saved,
      failed: current?.failed === key,
      toggle() {
        try {
          const next = changeSavedIdea(window.localStorage, scope, idea, !saved);
          setState({ scope, keys: next });
        } catch {
          setState({ scope, keys, failed: key });
        }
      },
    };
  }
  return { ideas: savedIdeaViews(keys, catalog), control };
}
