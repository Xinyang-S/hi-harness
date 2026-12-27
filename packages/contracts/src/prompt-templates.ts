import { z } from 'zod';

export const promptTemplateLimits = { count: 24, name: 64, text: 4000, fields: 8 } as const;
const slots = /\{\{([\p{L}][\p{L}\p{N}_-]{0,31})\}\}/gu;

export function promptFields(text: string) {
  return [...new Set([...text.matchAll(slots)].map((match) => match[1]!))];
}

/** Replace only slots from the original template. Values remain literal user text. */
export function fillPrompt(text: string, values: ReadonlyMap<string, string>) {
  if (promptFields(text).some((key) => !values.get(key)?.trim())) return;
  return text.replace(slots, (_, key: string) => values.get(key)!);
}

export const PromptTemplateContentSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(promptTemplateLimits.name)
    .regex(/^[^\r\n\u0000\ufffc]+$/),
  text: z
    .string()
    .max(promptTemplateLimits.text)
    .refine(
      (value) =>
        !!value.trim() &&
        !/[\u0000\ufffc]/u.test(value) &&
        promptFields(value).length <= promptTemplateLimits.fields,
    ),
});

export type PromptTemplate = z.infer<typeof PromptTemplateContentSchema> & { id: string };
export type PromptTemplateList = { revision: number; items: PromptTemplate[] };
const expectedRevision = z.number().int().nonnegative();
export const PromptTemplateChangeSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    expectedRevision,
    template: PromptTemplateContentSchema,
  }),
  z.strictObject({
    action: z.literal('edit'),
    id: z.uuid(),
    expectedRevision,
    template: PromptTemplateContentSchema,
  }),
  z.strictObject({ action: z.literal('remove'), id: z.uuid(), expectedRevision }),
]);
export type PromptTemplateChange = z.infer<typeof PromptTemplateChangeSchema>;
