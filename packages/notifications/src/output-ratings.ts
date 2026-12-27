import {
  ApplicationError,
  type OutputInput,
  type OutputRating,
  type OutputRatingsInput,
  type OutputResult,
  type RequestContext,
} from '@hi-harness/contracts';
import type { StorageTransaction } from '@hi-harness/storage';

type Source = OutputResult & {
  principalId: string;
  direct: boolean;
  digestKey?: string;
  origin: { conversationId: string; runId: string };
  input: OutputInput;
};
type Receipt = Omit<OutputRating, 'revision' | 'value'>;
type Saved = Receipt & { principalId: string; value: OutputRating['value'] };
const collection = 'output-ratings';

/** A single visible chat message must map to exactly one confirmed, non-direct write. */
function match(
  sources: readonly Source[],
  principalId: string,
  conversationId: string,
  target: { runId: string; messageId: string },
): Receipt | undefined {
  const matches = sources.filter(
    (source) =>
      source.principalId === principalId &&
      source.origin.conversationId === conversationId &&
      source.origin.runId === target.runId &&
      !source.mergedInto &&
      source.deliveries.some(
        (delivery) =>
          delivery.channelId === 'conversation' &&
          delivery.state === 'written' &&
          delivery.messageId === target.messageId,
      ),
  );
  const [source] = matches;
  if (
    matches.length !== 1 ||
    !source ||
    source.direct !== false ||
    source.input.content.type !== 'text' ||
    source.status !== 'written' ||
    !source.writtenAt ||
    source.digestKey ||
    (source.decision !== 'now' && source.decision !== 'inapp')
  )
    return;
  return { conversationId, ...target, requestId: source.requestId };
}

export async function outputRatings(
  tx: StorageTransaction,
  context: RequestContext,
  input: OutputRatingsInput,
  sources: readonly Source[],
): Promise<OutputRating[]> {
  const { principalId } = context;
  const targets = input.action === 'read' ? input.targets : [input.target];
  const receipts = new Map<string, Receipt>();
  for (const target of targets) {
    const receipt = match(sources, principalId, input.conversationId, target);
    if (receipt) receipts.set(receipt.requestId, receipt);
  }
  const rows = receipts.size ? await tx.getMany<Saved>(collection, [...receipts.keys()]) : [];
  const ratings: OutputRating[] = [];
  for (const receipt of receipts.values()) {
    const row = rows.find((item) => item.id === receipt.requestId);
    if (
      row &&
      (row.value.principalId !== principalId ||
        row.value.requestId !== receipt.requestId ||
        row.value.runId !== receipt.runId ||
        row.value.conversationId !== receipt.conversationId ||
        row.value.messageId !== receipt.messageId)
    )
      continue;
    ratings.push({ ...receipt, revision: row?.revision ?? 0, value: row?.value.value ?? null });
  }
  if (input.action === 'read') return ratings;
  const current = ratings[0];
  if (!current || current.requestId !== input.requestId)
    throw new ApplicationError('not_found', 'Reminder not found');
  if (input.expectedRevision !== current.revision)
    throw new ApplicationError('conflict', 'Reminder rating changed');
  if (current.value === input.value) return [current];

  // A withdrawn rating keeps its revision so a delayed edit cannot restore it.
  const stored = await tx.put<Saved>(collection, {
    id: current.requestId,
    expectedRevision: current.revision || null,
    value: {
      principalId,
      conversationId: current.conversationId,
      runId: current.runId,
      messageId: current.messageId,
      requestId: current.requestId,
      value: input.value,
    },
  });
  return [{ ...current, revision: stored.revision, value: stored.value.value }];
}
