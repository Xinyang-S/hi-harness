import { z } from 'zod';

export const ChatFindSchema = z
  .strictObject({
    query: z.string().trim().min(1).max(160),
    role: z.enum(['assistant', 'user']).optional(),
    caseSensitive: z.boolean().optional(),
    beforeSeq: z.number().int().positive().optional(),
    around: z
      .strictObject({ messageId: z.string().min(1).max(4096), seq: z.number().int().nonnegative() })
      .optional(),
  })
  .refine((value) => value.beforeSeq === undefined || !value.around);
export type ChatFindInput = z.infer<typeof ChatFindSchema>;
export type ChatFindLine = {
  role: 'assistant' | 'user';
  seq: number;
  createdAt: string;
  text: string;
};
export type ChatFindHit = Omit<ChatFindLine, 'text'> & {
  messageId: string;
  prefix: string;
  match: string;
  suffix: string;
};
export type ChatFindResult =
  | { kind: 'matches'; items: ChatFindHit[]; examined: number; beforeSeq?: number }
  | {
      kind: 'context';
      focus: ChatFindHit;
      earlier: ChatFindLine[];
      later: ChatFindLine[];
      unique: boolean;
    };
