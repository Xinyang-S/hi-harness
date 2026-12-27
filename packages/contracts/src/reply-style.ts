import { z } from 'zod';

export const replyVoices = [
  'default',
  'professional',
  'friendly',
  'candid',
  'quirky',
  'efficient',
  'cynical',
] as const;
export const replyTraits = ['warmth', 'enthusiasm', 'emoji', 'visual', 'headings'] as const;
export type ReplyVoice = (typeof replyVoices)[number];
export type ReplyTrait = (typeof replyTraits)[number];

const level = z.enum(['more', 'less']);
const emojiLevel = z.enum(['every_sentence', ...level.options]);
export const ReplyStyleSchema = z.strictObject({
  voice: z.enum(replyVoices).optional(),
  warmth: level.optional(),
  enthusiasm: level.optional(),
  emoji: emojiLevel.optional(),
  visual: z.literal('minimal').optional(),
  headings: level.optional(),
});
export type ReplyStyle = z.infer<typeof ReplyStyleSchema>;

/** Shared by prompt generation and local previews. Explicit trait values take precedence. */
export const replyPresetTraits: Readonly<Record<ReplyVoice, Readonly<Omit<ReplyStyle, 'voice'>>>> =
  {
    default: {},
    professional: { enthusiasm: 'less', emoji: 'less', headings: 'more' },
    friendly: { warmth: 'more', enthusiasm: 'more' },
    candid: { warmth: 'less', emoji: 'less' },
    quirky: { warmth: 'more', enthusiasm: 'more', emoji: 'more', headings: 'less' },
    efficient: { enthusiasm: 'less', emoji: 'less', visual: 'minimal', headings: 'more' },
    cynical: { warmth: 'less', enthusiasm: 'less', emoji: 'less', headings: 'less' },
  };

// Each write touches one setting. Null restores the preset value.
export const ReplyStyleChangeSchema = z.discriminatedUnion('key', [
  z.strictObject({ key: z.literal('voice'), value: z.enum(replyVoices) }),
  z.strictObject({ key: z.literal('emoji'), value: emojiLevel.nullable() }),
  z.strictObject({
    key: z.enum(['warmth', 'enthusiasm', 'headings']),
    value: level.nullable(),
  }),
  z.strictObject({ key: z.literal('visual'), value: z.literal('minimal').nullable() }),
]);
export type ReplyStyleChange = z.infer<typeof ReplyStyleChangeSchema>;

// A reviewed set of edits has one precondition, evaluated only on fields the user changed.
export const ReplyStyleBatchSchema = z.strictObject({
  expected: ReplyStyleSchema,
  changes: z
    .array(ReplyStyleChangeSchema)
    .min(1)
    .max(1 + replyTraits.length)
    .refine((changes) => new Set(changes.map(({ key }) => key)).size === changes.length),
});
export type ReplyStyleBatch = z.infer<typeof ReplyStyleBatchSchema>;
export const ReplyStyleWriteSchema = z.union([ReplyStyleChangeSchema, ReplyStyleBatchSchema]);
export type ReplyStyleWrite = z.infer<typeof ReplyStyleWriteSchema>;
