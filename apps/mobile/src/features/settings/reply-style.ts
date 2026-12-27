import {
  replyTraits,
  replyVoices,
  ReplyStyleChangeSchema,
  ReplyStyleSchema,
  type ReplyStyle,
  type ReplyStyleChange,
} from '@hi-harness/contracts';
import type { ChatClientInstance } from '../../session/chat-coordinator';

export const styleFields = ['voice', ...replyTraits] as const;
export type StyleField = (typeof styleFields)[number];
export type StyleValue = Exclude<ReplyStyle[StyleField], undefined>;

export function styleOptions(field: StyleField): readonly StyleValue[] {
  switch (field) {
    case 'voice':
      return replyVoices;
    case 'visual':
      return ['default', 'minimal'];
    case 'emoji':
      return ['default', 'more', 'every_sentence', 'less'];
    default:
      return ['default', 'more', 'less'];
  }
}

export function styleValue(style: ReplyStyle, field: StyleField): StyleValue {
  return style[field] ?? 'default';
}

export function styleChange(field: StyleField, value: StyleValue): ReplyStyleChange {
  return ReplyStyleChangeSchema.parse({
    key: field,
    value: field !== 'voice' && value === 'default' ? null : value,
  });
}

type StyleClient = Pick<ChatClientInstance, 'replyStyle' | 'changeReplyStyle'>;

/** Re-read before writing one field. Changes to other settings must survive. */
export async function saveStyle(
  client: StyleClient,
  original: ReplyStyle,
  change: ReplyStyleChange,
  active: () => boolean,
) {
  if (!active()) return;
  const current = ReplyStyleSchema.parse(await client.replyStyle());
  if (!active()) return;
  const expected = change.value ?? 'default';
  const actual = styleValue(current, change.key);
  if (actual === expected) return { style: current, conflict: false };
  if (actual !== styleValue(original, change.key)) return { style: current, conflict: true };
  const saved = ReplyStyleSchema.parse(await client.changeReplyStyle(change));
  if (!active()) return;
  return { style: saved, conflict: styleValue(saved, change.key) !== expected };
}
