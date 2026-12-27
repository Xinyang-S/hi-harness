import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import {
  ApplicationError,
  skillPresetCommand,
  skillPresetName,
  type SkillPresetCommand,
  type SkillPresetPreview,
  type SkillPresetResult,
  type SkillPresetSummary,
} from '@hi-harness/contracts';
import {
  fingerprintWorkspaceFile,
  listDirectories,
  listRegularFiles,
  localDirectoryHasEntries,
  readLocalConfigText,
  statWorkspaceFile,
  updatePrivateTextFile,
} from '@hi-harness/fs';
import type { Skill } from './index.js';

const maxPresets = 12;
const maxSkills = 512;
const stored = z
  .strictObject({
    id: z.uuid(),
    name: skillPresetName,
    createdAt: z.iso.datetime(),
    skills: z
      .array(
        z.strictObject({
          name: z.string().min(1),
          source: z.string().min(1),
          enabled: z.boolean(),
          fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        }),
      )
      .max(maxSkills),
    excluded: z.number().int().nonnegative(),
  })
  .refine(({ skills }) => new Set(skills.map((item) => item.name)).size === skills.length);
const collection = z
  .array(stored)
  .max(maxPresets)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length);
type Preset = z.infer<typeof stored>;

// Preserve optional metadata on every single-skill toggle and catalog sync. Reading
// the live disabled list never depends on preset availability or schema versions.
export function readPreferences(text: string | null | undefined) {
  const preferences =
    text == null
      ? { disabled: [] }
      : (JSON.parse(text) as { disabled: string[]; presets?: unknown });
  if (
    !Array.isArray(preferences?.disabled) ||
    preferences.disabled.some((item) => typeof item !== 'string')
  )
    throw new Error('Invalid skills.json');
  return preferences;
}

function summary({ id, name, createdAt, skills, excluded }: Preset): SkillPresetSummary {
  return {
    id,
    name,
    createdAt,
    count: skills.length,
    enabled: skills.filter((item) => item.enabled).length,
    excluded,
  };
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// Include supporting files. Never apply a preference to only a partial match.
async function fingerprint(skill: Skill) {
  const pending = [''];
  const files: [string, string][] = [];
  let folders = 0;
  let remaining = 1024 * 1024;
  while (pending.length) {
    const relative = pending.pop()!;
    const folder = path.join(skill.directory, relative);
    if (
      ++folders > 200 ||
      (await localDirectoryHasEntries(folder, (entry) => !entry.isDirectory() && !entry.isFile()))
    )
      return;
    for (const child of await listDirectories(folder)) pending.push(path.join(relative, child));
    for (const file of await listRegularFiles(folder)) {
      if (files.length >= 200) return;
      const name = path.join(relative, file);
      const { sizeBytes } = await statWorkspaceFile(skill.directory, name, remaining);
      const current = await fingerprintWorkspaceFile(skill.directory, name);
      if (sizeBytes !== current.sizeBytes || sizeBytes > remaining) return;
      remaining -= sizeBytes;
      files.push([name, current.sha256]);
    }
  }
  if (files.some(([name, hash]) => name === 'SKILL.md' && hash === skill.contentHash))
    return digest(files);
}

async function snapshot(skills: Skill[], disabled: Set<string>, sharedWorkspace?: string) {
  if (skills.length > maxSkills)
    throw new ApplicationError('invalid_request', 'skill_preset_too_large');
  const shared = new Set(
    sharedWorkspace ? await listDirectories(path.join(sharedWorkspace, 'skills')) : [],
  );
  const result = [];
  for (const skill of skills) {
    const { name, source } = skill;
    // Preferences are keyed by name. A profile's additional catalog can take
    // precedence over a personal/synced skill in local Codex conversations.
    const shadowed = source !== 'builtin' && shared.has(name);
    const hash = shadowed ? undefined : await fingerprint(skill).catch(() => undefined);
    result.push({ name, source, enabled: !disabled.has(name), fingerprint: hash, shadowed });
  }
  return result;
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;
function preview(workspace: string, preset: Preset, current: Snapshot): SkillPresetPreview {
  const saved = new Map(preset.skills.map((skill) => [skill.name, skill]));
  const changes: SkillPresetPreview['changes'] = [];
  const skipped: SkillPresetPreview['skipped'] = [];
  let unchanged = 0;
  for (const { name, source, enabled, fingerprint, shadowed } of current) {
    const previous = saved.get(name);
    saved.delete(name);
    if (shadowed) skipped.push({ name, source, reason: 'shared' });
    else if (!fingerprint) skipped.push({ name, source, reason: 'unverified' });
    else if (!previous) skipped.push({ name, source, reason: 'new' });
    else if (previous.source !== source || previous.fingerprint !== fingerprint)
      skipped.push({
        name,
        source,
        reason: 'changed',
        ...(source !== previous.source && { previousSource: previous.source }),
      });
    else if (enabled !== previous.enabled)
      changes.push({ name, source, enabled: previous.enabled });
    else unchanged++;
  }
  for (const { name, source } of saved.values()) skipped.push({ name, source, reason: 'missing' });
  return {
    preset: summary(preset),
    revision: digest([workspace, preset, current]),
    changes,
    skipped,
    unchanged,
  };
}

export async function managePresets(
  workspace: string,
  input: SkillPresetCommand,
  inventory: () => Promise<Skill[]>,
  sharedWorkspace?: string,
): Promise<SkillPresetResult> {
  const command = skillPresetCommand.parse(input);
  const file = path.join(workspace, 'skills.json');
  const capture = async (disabled: Set<string>) =>
    snapshot(await inventory(), disabled, sharedWorkspace);
  function find(items: Preset[], id: string) {
    const preset = items.find((item) => item.id === id);
    if (!preset) throw new ApplicationError('not_found', 'skill_preset_missing');
    return preset;
  }
  if (command.action === 'list' || command.action === 'preview') {
    const current = readPreferences(await readLocalConfigText(file, { optional: true }));
    const items = collection.parse(current.presets ?? []);
    if (command.action === 'list') return { items: items.map(summary) };
    return preview(workspace, find(items, command.id), await capture(new Set(current.disabled)));
  }

  let result: SkillPresetResult;
  // The same cross-process lock as individual toggles makes confirmation and
  // publication one operation, even if two windows submit different reviews.
  await updatePrivateTextFile(file, async (text) => {
    const current = readPreferences(text);
    const items = collection.parse(current.presets ?? []);
    const disabled = new Set(current.disabled);
    if (command.action === 'save') {
      if (
        items.length >= maxPresets ||
        items.some((item) => item.name.toLowerCase() === command.name.toLowerCase())
      )
        throw new ApplicationError('conflict', 'skill_preset_name_or_limit');
      const state = await capture(disabled);
      const skills = state.flatMap(({ name, source, fingerprint, enabled }) =>
        fingerprint ? [{ name, source, fingerprint, enabled }] : [],
      );
      if (!skills.length) throw new ApplicationError('invalid_request', 'skill_preset_empty');
      items.unshift({
        id: randomUUID(),
        name: command.name,
        createdAt: new Date().toISOString(),
        skills,
        excluded: state.length - skills.length,
      });
    } else {
      const preset = find(items, command.id);
      if (command.action === 'remove') items.splice(items.indexOf(preset), 1);
      else {
        const review = preview(workspace, preset, await capture(disabled));
        if (review.revision !== command.revision)
          throw new ApplicationError('conflict', 'skill_preset_changed');
        for (const change of review.changes) {
          if (change.enabled) disabled.delete(change.name);
          else disabled.add(change.name);
        }
        current.disabled = [...disabled].sort();
      }
    }
    result = command.action === 'apply' ? { status: 'ok' } : { items: items.map(summary) };
    if (items.length) current.presets = items;
    else delete current.presets;
    // Reserve space for ordinary toggles within the existing 1 MiB settings budget.
    const output = JSON.stringify(current, null, 2) + '\n';
    if (Buffer.byteLength(output) > (command.action === 'save' ? 768 : 1024) * 1024)
      throw new ApplicationError('invalid_request', 'skill_preset_too_large');
    return output;
  });
  return result!;
}
