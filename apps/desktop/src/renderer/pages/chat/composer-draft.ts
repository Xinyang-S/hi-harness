import type { PreparedSessionReference } from '@hi-harness/contracts';
import type { Attachment } from './attachments.js';

export type ComposerDraft = {
  text: string;
  attachments: Attachment[];
  references: PreparedSessionReference[];
  contextText?: string | undefined;
  shortcut?: { text: string; guide: string } | undefined;
};

export const emptyComposerDraft: ComposerDraft = { text: '', attachments: [], references: [] };

export function appendDraftText(current: string, addition: string) {
  if (!addition) return current;
  return current.trim() ? current + '\n\n' + addition : addition;
}

export type DraftPrefill = { text: string; contextText?: string | undefined; replace?: boolean };

export function hasVisibleDraft(draft: ComposerDraft) {
  return Boolean(draft.text.trim() || draft.attachments.length || draft.references.length);
}

export function applyPrefill(draft: ComposerDraft, prefill: DraftPrefill): ComposerDraft {
  const keepContext = !prefill.replace && hasVisibleDraft(draft);
  return {
    ...draft,
    text: prefill.replace ? prefill.text : appendDraftText(draft.text, prefill.text),
    contextText: keepContext
      ? appendDraftText(draft.contextText ?? '', prefill.contextText ?? '') || undefined
      : prefill.contextText,
    references: prefill.replace ? [] : draft.references,
    shortcut: prefill.replace ? undefined : draft.shortcut,
  };
}

export class ConversationDrafts {
  private entries = new Map<string, ComposerDraft>();
  private listeners = new Set<() => void>();

  // Main and Goal use real conversation IDs that are absent from navigation summaries.
  private chats = new Map<string | null, string>();
  private revision = 0;
  version = () => this.revision;

  rememberChat(goalId: string | null, conversationId: string) {
    if (this.chats.get(goalId) === conversationId) return;
    this.chats.set(goalId, conversationId);
    this.changed();
  }

  chatId(goalId: string | null) {
    return this.chats.get(goalId);
  }

  previews() {
    return Array.from(this.entries)
      .filter(([, draft]) => hasVisibleDraft(draft))
      .map(([id, draft]) => ({
        id,
        text: draft.text,
        files: draft.attachments.length,
        references: draft.references.length,
      }))
      .reverse();
  }

  get(id: string) {
    return this.entries.get(id) ?? emptyComposerDraft;
  }

  restoreUnsent(id: string, original: ComposerDraft) {
    const current = this.get(id);
    if (current === original) return true;
    if (current !== emptyComposerDraft) return false;
    this.set(id, original);
    return true;
  }

  hasDraftOutside(id: string) {
    for (const [key, draft] of this.entries) {
      if (key !== id && hasVisibleDraft(draft)) return true;
    }
    return false;
  }

  set(id: string, draft: ComposerDraft) {
    if (draft.text || draft.attachments.length || draft.references.length) {
      // A cleared message must not lend its hidden material to the next one.
      const clearContext = !draft.text.trim() && (draft.contextText || draft.shortcut);
      // Retain last-edit order without recording timestamps or writing to storage.
      this.entries.delete(id);
      this.entries.set(
        id,
        clearContext ? { ...draft, contextText: undefined, shortcut: undefined } : draft,
      );
    } else if (!this.entries.delete(id)) return;
    this.changed();
  }

  private changed() {
    this.revision++;
    for (const notify of this.listeners) notify();
  }

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };
}
