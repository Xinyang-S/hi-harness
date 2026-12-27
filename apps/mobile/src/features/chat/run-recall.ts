import type { ChatMessage } from '@hi-harness/contracts';
import type { ChatTranslator } from './chat-projection';

type Memory = NonNullable<ChatMessage['recalledMemories']>[number];
export interface RecallItem {
  title: string;
  excerpt: string;
  source: 'local' | 'remote' | 'other';
  date?: string;
}

function day(value: string | undefined) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return;
  const instant = new Date(value + 'T00:00:00Z');
  if (Number.isFinite(instant.getTime()) && instant.toISOString().startsWith(value)) return value;
}

// The chip is a disclosure for this reply only. Never expose storage paths or fetch current entries.
export function memoryItems(message: ChatMessage): RecallItem[] {
  if (
    message.role !== 'assistant' ||
    message.card ||
    message.userInputRequest ||
    message.source?.kind === 'goal' ||
    !Array.isArray(message.recalledMemories)
  )
    return [];
  return message.recalledMemories.flatMap((item: Memory) => {
    if (typeof item?.excerpt !== 'string' || !item.excerpt.trim()) return [];
    const date = day(item.occurredAt);
    return [
      {
        title: typeof item.title === 'string' ? item.title.trim() : '',
        excerpt: item.excerpt,
        source:
          item.source === 'local' || item.source === 'pa'
            ? 'local'
            : item.source === 'remote'
              ? 'remote'
              : 'other',
        ...(date ? { date } : {}),
      },
    ];
  });
}

export function memoryLabel(item: RecallItem, t: ChatTranslator) {
  const label = t(`recall.${item.source}`);
  return item.date ? label + ' · ' + item.date : label;
}

export function matchingItems(items: readonly RecallItem[], query: string, t: ChatTranslator) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      if (!words.length) return true;
      const plain = [item.title, item.excerpt, memoryLabel(item, t)].join(' ').toLowerCase();
      return words.every((word) => plain.includes(word));
    });
}

export function correctionText(
  item: RecallItem,
  correction: string,
  include: boolean,
  t: ChatTranslator,
) {
  const text = correction.trim();
  if (!text) return '';
  const quoted = include
    ? '\n\n' +
      item.excerpt
        .split(/\r\n?|\n/)
        .map((line) => '> ' + line)
        .join('\n')
    : '';
  return t('recall.preface') + quoted + '\n\n' + text;
}

export function appendCorrection(draft: string, body: string) {
  return draft ? draft + '\n\n' + body : body;
}

export function sameRecall(previous: ChatMessage, current: ChatMessage | undefined) {
  if (previous === current) return true;
  return (
    !!current &&
    current.id === previous.id &&
    current.runId === previous.runId &&
    current.text === previous.text &&
    JSON.stringify(memoryItems(previous)) === JSON.stringify(memoryItems(current))
  );
}
