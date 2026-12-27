import { z } from 'zod';

export const skillPresetName = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\p{Cc}]+$/u);
const id = z.uuid();
export const skillPresetCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('save'), name: skillPresetName }),
  z.strictObject({ action: z.literal('preview'), id }),
  z.strictObject({ action: z.literal('apply'), id, revision: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.strictObject({ action: z.literal('remove'), id }),
]);

export type SkillPresetCommand = z.infer<typeof skillPresetCommand>;
export type SkillPresetSummary = {
  id: string;
  name: string;
  createdAt: string;
  count: number;
  enabled: number;
  excluded: number;
};
export type SkillPresetList = { items: SkillPresetSummary[] };
export type SkillPresetPreview = {
  preset: SkillPresetSummary;
  revision: string;
  changes: { name: string; source: string; enabled: boolean }[];
  skipped: {
    name: string;
    source: string;
    reason: 'new' | 'missing' | 'changed' | 'unverified' | 'shared';
    previousSource?: string;
  }[];
  unchanged: number;
};
export type SkillPresetResult = SkillPresetList | SkillPresetPreview | { status: 'ok' };
