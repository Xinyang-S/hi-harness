import { z } from 'zod';

export const TranscriptFindSchema = z.strictObject({
  sourceId: z.string().min(1).max(200),
  id: z.string().min(1).max(1000),
  query: z.string().trim().min(1).max(160),
  focus: z
    .strictObject({
      revision: z.string().regex(/^[a-f0-9]{64}$/u),
      occurrence: z.number().int().min(1).max(100),
    })
    .optional(),
});
export type TranscriptFindInput = z.infer<typeof TranscriptFindSchema>;
export type TranscriptFindResult =
  | { kind: 'absent' }
  | {
      kind: 'match';
      title: string;
      updatedAt?: string;
      revision: string;
      occurrence: number;
      count: number;
      more: boolean;
      prefix: string;
      match: string;
      suffix: string;
    };
