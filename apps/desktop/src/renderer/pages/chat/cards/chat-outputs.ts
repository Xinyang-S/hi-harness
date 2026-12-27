import type { ChatMessage, ConversationArtifact } from '@hi-harness/contracts';

export function chatOutputs(
  conversationId: string,
  artifacts: readonly ConversationArtifact[],
  messages: readonly ChatMessage[],
  cards: ReadonlyMap<string, readonly ConversationArtifact[]>,
) {
  // Link to the row that actually renders the card. A report from another
  // conversation or an unrelated turn with the same title is not a source.
  const anchors = new Map<ConversationArtifact, string>();
  for (const { id, source, runId, origin, card } of messages) {
    const items = cards.get(id);
    if (
      !items ||
      card ||
      origin === 'event' ||
      (source &&
        (source.kind !== 'speak' ||
          source.conversationId !== conversationId ||
          (runId && runId !== source.runId)))
    )
      continue;
    const run = runId ?? source?.runId;
    for (const item of items) if (run && run === item.runId) anchors.set(item, id);
  }

  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const item of artifacts) {
    if (seen.has(item.id)) ambiguous.add(item.id);
    seen.add(item.id);
  }
  const entries = artifacts.flatMap((item, index) => {
    if (!item.id || ambiguous.has(item.id)) return [];
    const time = Date.parse(item.createdAt);
    return [
      {
        item,
        number: index + 1,
        type: (item.subtype?.trim() || item.type.trim()).toUpperCase(),
        messageId: anchors.get(item),
        timestamp: Number.isFinite(time) ? time : undefined,
      },
    ];
  });
  return entries;
}

export function outputPreview({
  id,
  runId,
  title,
  type,
  subtype,
  createdAt,
  summary,
}: ConversationArtifact): ConversationArtifact {
  // Only the scoped preview endpoint can resolve a target. The list is metadata.
  return {
    id,
    title,
    type,
    createdAt,
    ...(runId && { runId }),
    ...(subtype && { subtype }),
    ...(summary && { summary }),
  };
}

export function matchingOutputs(
  entries: ReturnType<typeof chatOutputs>,
  query: string,
  type: string,
  oldest: boolean,
  linked = false,
) {
  const needle = query.trim().toLowerCase();
  return entries
    .filter((entry) => {
      if (linked && !entry.messageId) return false;
      if (type && entry.type !== type) return false;
      const { title, summary } = entry.item;
      return !needle || [title, summary].some((value) => value?.toLowerCase().includes(needle));
    })
    .sort((a, b) => {
      if (a.timestamp === undefined && b.timestamp !== undefined) return 1;
      if (b.timestamp === undefined && a.timestamp !== undefined) return -1;
      const order = (a.timestamp ?? 0) - (b.timestamp ?? 0) || a.number - b.number;
      return oldest ? order : -order;
    });
}
