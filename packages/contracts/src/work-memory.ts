import { z } from 'zod';
import type { RequestContext } from './common.js';

const thread = { sourceId: z.string().min(1).max(200), threadId: z.string().min(1).max(512) };
export const WorkMemoryCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('preview'), ...thread }),
  z.strictObject({
    action: z.literal('enable'),
    ...thread,
    review: z.string().regex(/^[a-f0-9]{64}$/),
    includeExisting: z.boolean(),
  }),
  z.strictObject({
    action: z.enum(['pause', 'resume', 'revoke', 'check']),
    id: z.string().uuid(),
    revision: z.string().uuid(),
  }),
]);
export type WorkMemoryCommand = z.infer<typeof WorkMemoryCommandSchema>;
export interface WorkMemoryThread {
  sourceId: string;
  threadId: string;
  title: string;
}
export interface WorkMemoryReview extends WorkMemoryThread {
  review: string;
  userMessages: number;
}
export interface WorkMemoryRule extends WorkMemoryThread {
  id: string;
  revision: string;
  paused: boolean;
  enabledAt: string;
  nextCheck: string;
  lastCheck?: string;
  processed: number;
  status: 'waiting' | 'current' | 'catchingUp' | 'unavailable' | 'changed' | 'tooLarge' | 'failed';
}
export interface WorkMemoryView {
  rules: WorkMemoryRule[];
  sources: string[];
  review?: WorkMemoryReview;
}
export type WorkMemorySync = (
  context: RequestContext,
  input: WorkMemoryCommand,
) => Promise<WorkMemoryView>;
