import {
  ApplicationError,
  stripSidechatSystemText,
  type ConversationView,
  type MessageView,
  type RequestContext,
  type SidechatBranchesInput,
  type SidechatBranchPage,
  type SidechatBranch,
  type SidechatBranchLink,
  type SidechatSummary,
  type SidechatWorkspace,
} from '@hi-harness/contracts';
import { extractAttachmentViews } from '@hi-harness/contracts/chat-attachment';
import { conversationMessageKey, type StorageTransaction } from '@hi-harness/storage';
import { withRuntimeSelection } from './runtime-selection.js';

const nodes = 'sidechat-fork-nodes';
const edges = 'sidechat-fork-children';
const pageSize = 12;
type Point = { conversationId: string; messageId: string; seq: number; whole: boolean };
interface Node {
  principalId: string;
  delegationRef?: string;
  parent?: Point;
  children: number;
}

function ours(node: Node, context: RequestContext) {
  return node.principalId === context.principalId && node.delegationRef === context.delegationRef;
}
const position = (id: string, ordinal: number) => JSON.stringify([id, ordinal]);
function unavailable(): never {
  throw new ApplicationError('not_found', 'Branch unavailable');
}

/** Assign a stable ordinal in the same transaction that publishes the verified fork. */
export async function recordSidechatBranch(
  tx: StorageTransaction,
  context: RequestContext,
  end: MessageView,
  childId: string,
  whole: boolean,
) {
  const { conversationId, messageId, seq } = end;
  const record = await tx.get<Node>(nodes, conversationId);
  const identity = {
    principalId: context.principalId,
    ...(context.delegationRef !== undefined && { delegationRef: context.delegationRef }),
  };
  const parent = record?.value ?? { ...identity, children: 0 };
  if (!ours(parent, context)) unavailable();
  const ordinal = parent.children + 1;
  await tx.put(nodes, {
    id: conversationId,
    expectedRevision: record?.revision ?? null,
    value: { ...parent, children: ordinal },
  });
  await tx.put(edges, {
    id: position(conversationId, ordinal),
    expectedRevision: null,
    value: childId,
  });
  await tx.put(nodes, {
    id: childId,
    expectedRevision: null,
    value: { ...identity, children: 0, parent: { conversationId, messageId, seq, whole } },
  });
}

export async function markSidechatBranches(
  tx: StorageTransaction,
  context: RequestContext,
  sessions: SidechatSummary[],
) {
  const rows = await tx.getMany<Node>(
    nodes,
    sessions.map((item) => item.conversationId),
  );
  const linked = new Set(rows.filter((row) => ours(row.value, context)).map((row) => row.id));
  for (const session of sessions)
    if (linked.has(session.conversationId)) session.hasBranches = true;
}

function link(
  target: SidechatBranch,
  point: Point,
  message: MessageView | undefined,
): SidechatBranchLink {
  const entry = { ...target, whole: point.whole, sourceMessageId: point.messageId };
  if (
    !message ||
    message.role !== 'assistant' ||
    message.conversationId !== point.conversationId ||
    message.messageId !== point.messageId ||
    message.seq !== point.seq ||
    message.origin ||
    message.sourceRef ||
    message.userInputRequest ||
    message.transcriptOnly
  )
    return entry;
  const text = stripSidechatSystemText(message.displayText ?? message.text);
  const body = (
    text.includes('/.hh-attachments/') ? extractAttachmentViews(text).text : text
  ).trim();
  if (!body) return entry;
  const excerpt =
    body.slice(0, 240).replace(/[\uD800-\uDBFF]$/, '') + (body.length > 240 ? '…' : '');
  return { ...entry, excerpt };
}

/** Follow explicit relationships only. Never infer a parent from titles or read native history. */
export async function sidechatBranches(
  tx: StorageTransaction,
  context: RequestContext,
  sources: SidechatWorkspace['sources'],
  input: SidechatBranchesInput,
): Promise<SidechatBranchPage> {
  const { conversationId, before } = input;
  const currentNode = (await tx.get<Node>(nodes, conversationId))?.value;
  if (!currentNode || !ours(currentNode, context)) unavailable();
  const end = Math.min(
    currentNode.children,
    before === undefined ? currentNode.children : before - 1,
  );
  const keys = Array.from({ length: Math.min(end, pageSize) }, (_, i) =>
    position(conversationId, end - i),
  );
  const childIds = (await tx.getMany<string>(edges, keys)).map((row) => row.value);
  const parentId = currentNode.parent?.conversationId;
  const related = parentId ? [parentId, ...childIds] : childIds;
  const relatives = await tx.getMany<Node>(nodes, related);
  const links = new Map(
    relatives.filter((row) => ours(row.value, context)).map((row) => [row.id, row.value]),
  );
  const views = await tx.getMany<ConversationView>('conversation-views', [
    conversationId,
    ...links.keys(),
  ]);
  const visible = new Map<string, SidechatBranch>();
  for (const { id, value } of views) {
    if (value.purpose !== 'history' || value.sidechatOrigin !== 'hh' || value.sidechatArchived)
      continue;
    const view = await withRuntimeSelection(tx, value);
    const source = sources.find((item) => item.profileId === view.runtimeProfileId);
    if (!source) continue;
    visible.set(id, {
      conversationId: id,
      title: stripSidechatSystemText(view.title),
      createdAt: view.createdAt,
      runtimeKind: source.kind,
      profileId: source.profileId,
    });
  }
  const current = visible.get(conversationId);
  if (!current) unavailable();
  const page: SidechatBranchPage = { current, children: [] };
  const points = new Map<string, Point>();
  if (parentId && currentNode.parent) {
    if (visible.has(parentId)) points.set(parentId, currentNode.parent);
    else page.parentUnavailable = true;
  }
  for (const id of childIds) {
    const point = links.get(id)?.parent;
    if (point?.conversationId === conversationId && visible.has(id)) points.set(id, point);
  }
  const key = (point: Point) => conversationMessageKey(point.conversationId, point.seq);
  const records = await tx.getMany<MessageView>('conversation-messages', [
    ...new Set([...points.values()].map(key)),
  ]);
  const messages = new Map(records.map((row) => [row.id, row.value]));
  for (const [id, point] of points) {
    const item = link(visible.get(id)!, point, messages.get(key(point)));
    if (id === parentId) page.parent = item;
    else page.children.push(item);
  }
  if (end > pageSize) page.nextBefore = end - pageSize + 1;
  return page;
}
