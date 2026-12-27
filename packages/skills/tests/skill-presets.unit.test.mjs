import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  builtinSkillsRoot,
  useBuiltinSkillsRoot,
  enabledSkills,
  manageSkillPresets,
  remapSkillPreferences,
  setSkillEnabled,
  installSkill,
  deleteSkill,
} from '../dist/index.js';

const body = (name) => '---\nname: ' + name + '\ndescription: Summarize\n---\n# Notes\n';
async function setup(t) {
  const workspace = await mkdtemp(join(tmpdir(), 'hh-presets-'));
  const original = builtinSkillsRoot;
  const builtin = join(workspace, 'bundled');
  useBuiltinSkillsRoot(builtin);
  t.after(async () => {
    useBuiltinSkillsRoot(original);
    await rm(workspace, { recursive: true, force: true });
  });
  const install = (name) => installSkill(workspace, [{ path: 'SKILL.md', text: body(name) }]);
  await install('notes');
  await install('writer');
  const shared = join(workspace, 'shared');
  const run = (command) => manageSkillPresets(workspace, command, shared);
  const set = (name, enabled) => setSkillEnabled(workspace, name, enabled);
  const save = async (name = 'Writing') => (await run({ action: 'save', name })).items[0];
  const preview = (id) => run({ action: 'preview', id });
  const apply = ({ preset, revision }) => run({ action: 'apply', id: preset.id, revision });
  const enabled = async () => (await enabledSkills(workspace)).map((item) => item.name);
  const file = join(workspace, 'skills.json');
  return { workspace, builtin, shared, install, run, set, save, preview, apply, enabled, file };
}

test('a named preset restores both directions in one write and keeps unrelated disabled names', async (t) => {
  const { workspace, file, run, set, save, preview, apply, enabled } = await setup(t);
  await writeFile(file, JSON.stringify({ disabled: ['future', 'writer'], otherSetting: 'keep' }));
  const saved = await save(' Writing ');
  assert.equal(saved.name, 'Writing');
  assert.equal(saved.enabled, 1);
  assert.equal(saved.count, 2);
  const rollback = await remapSkillPreferences(workspace, new Map(), ['other']);
  await rollback();
  await set('notes', false);
  await set('writer', true);
  const before = await readFile(file, 'utf8');
  const review = await preview(saved.id);
  assert.deepEqual(review.changes, [
    { name: 'notes', source: 'workspace', enabled: true },
    { name: 'writer', source: 'workspace', enabled: false },
  ]);
  assert.doesNotMatch(JSON.stringify(review), /fingerprint|SKILL\.md|Summarize/);
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual(await enabled(), ['writer']);
  assert.deepEqual(await apply(review), { status: 'ok' });
  assert.deepEqual(await enabled(), ['notes']);
  assert.equal((await preview(saved.id)).unchanged, 2);
  assert.deepEqual(await run({ action: 'remove', id: saved.id }), { items: [] });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {
    disabled: ['future', 'writer'],
    otherSetting: 'keep',
  });
  const replacement = await save();
  assert.notEqual(saved.id, replacement.id);
  await assert.rejects(apply(review), { code: 'not_found' });
});

test('new, absent, changed and shadowed names are never switched', async (t) => {
  const { workspace, builtin, shared, install, set, save, preview, apply, enabled } =
    await setup(t);
  await install('missing');
  await install('shared');
  await install('manual');
  await install('stable');
  const ref = join(workspace, 'skills', 'notes', 'reference.txt');
  await writeFile(ref, 'old');
  const { id } = await save();
  for (const name of ['notes', 'writer', 'shared', 'manual', 'stable']) await set(name, false);
  await install('recent');
  await set('recent', false);
  await deleteSkill(workspace, 'missing', 'workspace');
  await writeFile(ref, 'new');
  await writeFile(join(workspace, 'skills', 'manual', 'SKILL.md'), body('manual') + 'v2');
  await mkdir(join(builtin, 'writer'), { recursive: true });
  await writeFile(join(builtin, 'writer', 'SKILL.md'), body('writer'));
  await installSkill(shared, [{ path: 'SKILL.md', text: body('shared') }]);
  const review = await preview(id);
  assert.deepEqual(review.changes, [{ name: 'stable', source: 'workspace', enabled: true }]);
  assert.deepEqual(Object.fromEntries(review.skipped.map((item) => [item.name, item.reason])), {
    notes: 'changed',
    writer: 'changed',
    manual: 'changed',
    shared: 'shared',
    recent: 'new',
    missing: 'missing',
  });
  assert.equal(review.skipped.find((item) => item.name === 'writer').previousSource, 'workspace');
  await apply(review);
  assert.deepEqual(await enabled(), ['stable']);
});

test('review tokens reject changes from another window and from supporting files without a partial write', async (t) => {
  const { workspace, file, set, save, preview, apply, enabled } = await setup(t);
  const { id } = await save();
  await set('notes', false);
  const stale = await preview(id);
  await set('writer', false);
  const before = await readFile(file, 'utf8');
  await assert.rejects(apply(stale), { code: 'conflict' });
  const updated = await preview(id);
  await writeFile(join(workspace, 'skills', 'writer', 'extra.txt'), 'changed');
  await assert.rejects(apply(updated), { code: 'conflict' });
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual(await enabled(), []);
  const current = await preview(id);
  const attempts = await Promise.allSettled([apply(current), apply(current)]);
  assert.equal(attempts.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(attempts.find((item) => item.status === 'rejected').reason.code, 'conflict');
  assert.deepEqual(await enabled(), ['notes']);
});

test('a refreshed synced source with a localized name requires a fresh review', async (t) => {
  const { workspace, builtin, save, set, preview, apply, file } = await setup(t);
  const name = '研究 Skill';
  const dir = join(workspace, 'catalog', name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'SKILL.md'), body('research'));
  useBuiltinSkillsRoot(builtin, {
    id: 'partner',
    directory: 'catalog',
    manifestFile: 'catalog.json',
    displayNames: async () => new Map(),
  });
  const { id } = await save();
  await set(name, false);
  const review = await preview(id);
  assert.deepEqual(review.changes, [{ name, source: 'partner', enabled: true }]);
  await writeFile(join(dir, 'SKILL.md'), body('research') + 'updated');
  await assert.rejects(apply(review), { code: 'conflict' });
  const refreshed = await preview(id);
  assert.deepEqual(refreshed.skipped, [{ name, source: 'partner', reason: 'changed' }]);
  await apply(refreshed);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).disabled, [name]);
});

test('unverifiable packages are excluded even when their entry file still matches', async (t) => {
  const { workspace, save, preview, set, apply, enabled } = await setup(t);
  await writeFile(join(workspace, 'skills', 'notes', 'large'), Buffer.alloc(1024 * 1024));
  const saved = await save();
  assert.equal(saved.excluded, 1);
  await set('notes', false);
  await set('writer', false);
  const review = await preview(saved.id);
  assert.deepEqual(review.skipped, [{ name: 'notes', source: 'workspace', reason: 'unverified' }]);
  await apply(review);
  assert.deepEqual(await enabled(), ['writer']);
});

test('parallel saves, limits and malformed metadata leave unrelated switches intact', async (t) => {
  const { save, set, file, run } = await setup(t);
  const results = await Promise.allSettled([save('Writing'), save('writing')]);
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  for (let i = 0; i < 11; i++) await save('Preset ' + i);
  await assert.rejects(save('overflow'), { code: 'conflict' });
  assert.equal((await run({ action: 'list' })).items.length, 12);
  await assert.rejects(save(' \t '));
  await assert.rejects(save('x'.repeat(49)));
  const invalid = { disabled: ['notes'], presets: [{ id: 'incomplete' }] };
  await writeFile(file, JSON.stringify(invalid));
  await assert.rejects(save('extra'));
  await set('writer', false);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {
    ...invalid,
    disabled: ['notes', 'writer'],
  });
});
