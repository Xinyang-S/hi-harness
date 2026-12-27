import type { SidechatSummary, SidechatWorkspace } from '@hi-harness/contracts';
import type { ChatTranslator } from '../chat/chat-projection';
import { folderLabel, folderPaths, matchesProject } from '../chat/sidechat-folders';
import { sidechatSource, type Project } from '../chat/sidechats';

export const receiptStates = ['pending', 'received', 'reported'] as const;
export type ReceiptState = (typeof receiptStates)[number];

export function currentState(item: SidechatSummary, t: ChatTranslator) {
  if (item.status === 'attention') return t('chat.sidechat.attention');
  if (item.status === 'running') return t('chat.sidechat.working');
  if (item.autoSettled) return t('chat.sidechat.settled');
  if (item.status === 'review') return t('chat.sidechat.review');
  if (item.status === 'done') return t('chat.completed');
  return t('handoff.noState');
}

// A receipt names the dispatched turn. Never derive it from current status or settlement.
export function handoffRows(workspace: SidechatWorkspace | null, project?: Project) {
  const paths = folderPaths(workspace?.folders ?? []);
  const seen = new Set<string>();
  return (workspace?.sessions ?? []).flatMap((item) => {
    const receipt = item.handoff;
    if (
      seen.has(item.conversationId) ||
      !receipt ||
      item.external ||
      item.sidechatOrigin === 'external' ||
      !receiptStates.includes(receipt.status) ||
      !matchesProject(item, project, paths)
    )
      return [];
    seen.add(item.conversationId);
    const folder = folderLabel(paths, item.folderId) ?? item.repo;
    return [{ item, receipt, folder, source: sidechatSource(item, workspace) }];
  });
}
export type HandoffRow = ReturnType<typeof handoffRows>[number];

export function handoffView(
  rows: readonly HandoffRow[],
  query: string,
  state: ReceiptState | null,
) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const counts = { pending: 0, received: 0, reported: 0 };
  const items = rows.filter(({ item, source, folder, receipt }) => {
    if (words.length) {
      const terms = [
        item.title,
        item.profileId,
        source,
        folder,
        receipt.status === 'pending' ? '' : receipt.turnId,
      ]
        .join(' ')
        .toLowerCase();
      if (!words.every((word) => terms.includes(word))) return false;
    }
    counts[receipt.status]++;
    return !state || receipt.status === state;
  });
  return { items, counts };
}

export function receiptTime(value: string | undefined, language: string) {
  const instant = value ? new Date(value) : null;
  return instant && Number.isFinite(instant.getTime()) ? instant.toLocaleString(language) : '—';
}
