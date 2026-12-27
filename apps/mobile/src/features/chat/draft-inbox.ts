import type { SQLiteDatabase } from 'expo-sqlite';
import type { ChatClientInstance } from '../../session/chat-coordinator';
import type { ActiveChatTarget } from './chat-projection';

export type DraftRow = { key: string; updatedAt: string; text: string };
export type DraftCursor = Pick<DraftRow, 'key' | 'updatedAt'>;
type DraftDb = Pick<SQLiteDatabase, 'getFirstSync' | 'getAllSync'>;
export const draftPageSize = 20;

// Search literal text in the current scope without materializing every draft in JS.
// Use the same key that the coordinator uses for loading and persisting the composer.
export function listDrafts(db: DraftDb, scope: string, query: string, cursor?: DraftCursor) {
  const term = query.trim();
  const rows = db.getAllSync<DraftRow>(
    `SELECT conversation_id AS key, updated_at AS updatedAt, substr(draft_text, 1, 160) AS text
    FROM scoped_drafts WHERE scope_key = ? AND draft_text <> ''
    ${term ? 'AND instr(lower(draft_text), lower(?)) > 0' : ''}
    ${cursor ? 'AND (updated_at < ? OR (updated_at = ? AND conversation_id > ?))' : ''}
    ORDER BY updated_at DESC, conversation_id ASC LIMIT ?`,
    [
      scope,
      ...(term ? [term] : []),
      ...(cursor ? [cursor.updatedAt, cursor.updatedAt, cursor.key] : []),
      draftPageSize + 1,
    ],
  );
  const items = rows.slice(0, draftPageSize);
  const last = items.at(-1);
  return {
    items,
    next:
      last && rows.length > draftPageSize
        ? { key: last.key, updatedAt: last.updatedAt }
        : undefined,
  };
}

export function readDraft(db: DraftDb, scope: string, key: string) {
  return db.getFirstSync<DraftRow>(
    `SELECT conversation_id AS key, updated_at AS updatedAt, draft_text AS text
    FROM scoped_drafts WHERE scope_key = ? AND conversation_id = ? AND draft_text <> ''`,
    [scope, key],
  );
}

export function draftTarget(key: string): ActiveChatTarget {
  if (key === 'main') return { kind: 'main' };
  if (key.startsWith('goal:')) return { kind: 'goal', goalId: key.slice(5) };
  return { kind: 'conversation', conversationId: key };
}

export function draftMatches(original: DraftRow, current: DraftRow | null) {
  return (
    !!current &&
    original.key === current.key &&
    original.updatedAt === current.updatedAt &&
    original.text === current.text
  );
}

// Resolve a single destination without exposing the local text or changing chat state.
export async function resolveDraftTarget(
  client: Pick<ChatClientInstance, 'goal' | 'sidechats'>,
  key: string,
): Promise<ActiveChatTarget | null> {
  const target = draftTarget(key);
  if (target.kind === 'main') return target;
  if (target.kind === 'goal') {
    if (!target.goalId) return null;
    const goal = await client.goal(target.goalId);
    if (goal.goalId !== target.goalId || !['active', 'paused'].includes(goal.state)) return null;
    return { ...target, title: goal.title };
  }
  if (!target.conversationId) return null;
  const list = await client.sidechats({ onlyId: target.conversationId, limit: 1 });
  const item = list.sessions.find((item) => item.conversationId === target.conversationId);
  if (!item || item.archived !== false || item.external || item.sidechatOrigin === 'external')
    return null;
  return { ...target, title: item.title };
}
