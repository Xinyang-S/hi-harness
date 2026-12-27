import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  builtinSkillsRoot,
  listSkillFiles,
  previewSkillFile,
  useBuiltinSkillsRoot,
} from '../dist/index.js';

async function fixture(t) {
  const workspace = await mkdtemp(join(tmpdir(), 'skill-files-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const root = join(workspace, 'skills', 'meetings');
  await mkdir(root, { recursive: true });
  await writeFile(
    join(root, 'SKILL.md'),
    '---\nname: meetings\ndescription: notes\n---\nUse the agenda.',
  );
  return {
    workspace,
    root,
    list: () => listSkillFiles(workspace, 'meetings', 'workspace'),
    preview: (path) => previewSkillFile(workspace, 'meetings', 'workspace', path),
  };
}

test('management keeps source identity, including synced names, spaces and Unicode paths', async (t) => {
  const { workspace, root, preview } = await fixture(t);
  const name = '会议 Notes';
  const sync = join(workspace, 'catalog', name);
  const file = 'Agenda + 名称 & #1.md';
  await mkdir(sync, { recursive: true });
  await writeFile(join(sync, 'SKILL.md'), '---\nname: meetings\ndescription: synced\n---\n');
  await writeFile(join(sync, file), 'synced');
  await writeFile(join(root, file), 'mine');
  const original = builtinSkillsRoot;
  t.after(() => useBuiltinSkillsRoot(original));
  useBuiltinSkillsRoot(original, {
    id: 'custom',
    directory: 'catalog',
    manifestFile: 'names.json',
    displayNames: async () => new Map(),
  });
  assert.deepEqual(await preview(file), { text: 'mine' });
  assert.deepEqual(await listSkillFiles(workspace, name, 'custom'), {
    paths: ['SKILL.md', file],
    truncated: false,
  });
  assert.deepEqual(await previewSkillFile(workspace, name, 'custom', file), { text: 'synced' });
  await assert.rejects(previewSkillFile(workspace, 'meetings', 'custom', file), {
    code: 'skill_not_found',
  });
  await assert.rejects(listSkillFiles(workspace, name, 'other'), { code: 'skill_not_found' });
});

test('hidden entries, links and dependencies stay out of the user-facing inventory', async (t) => {
  const { workspace, root, list, preview } = await fixture(t);
  for (const dir of ['.private', 'node_modules', 'visible']) {
    await mkdir(join(root, dir));
    await writeFile(join(root, dir, 'readme.md'), 'text');
  }
  await writeFile(join(root, '.hidden'), 'hidden');
  await symlink(join(root, 'visible'), join(root, 'shortcut'), 'junction');
  assert.deepEqual(await list(), { paths: ['SKILL.md', 'visible/readme.md'], truncated: false });
  for (const path of [
    '.hidden',
    'visible/../SKILL.md',
    '/SKILL.md',
    'visible\\readme.md',
    'node_modules/readme.md',
    '.private/readme.md',
    'visible/readme.md:alt',
  ]) {
    await assert.rejects(preview(path), { code: 'invalid_path' });
  }
  await assert.rejects(preview('shortcut/readme.md'), { code: 'file_not_found' });
  await assert.rejects(listSkillFiles(workspace, root, 'workspace'), { code: 'skill_not_found' });
  await writeFile(join(root, 'SKILL.md'), 'missing skill metadata');
  await assert.rejects(list(), { code: 'skill_not_found' });
});

test('file text is UTF-8, bounded to one MiB and read from the live inventory', async (t) => {
  const { root, list, preview } = await fixture(t);
  const file = join(root, 'preview.txt');
  await writeFile(file, '');
  assert.deepEqual(await preview('preview.txt'), { text: '' });
  await writeFile(file, 'a'.repeat(1_048_576));
  assert.equal((await preview('preview.txt')).text.length, 1_048_576);
  await writeFile(file, 'a'.repeat(1_048_577));
  assert.deepEqual(await preview('preview.txt'), { unavailable: 'too_large' });
  for (const data of ['text\0', Buffer.from([255])]) {
    await writeFile(file, data);
    assert.deepEqual(await preview('preview.txt'), { unavailable: 'binary' });
  }
  assert.ok((await list()).paths.includes('preview.txt'));
  await rm(file);
  await assert.rejects(preview('preview.txt'), { code: 'file_not_found' });
});

test('a large folder is visibly limited and the main instructions remain first', async (t) => {
  const { root, list, preview } = await fixture(t);
  await Promise.all(
    Array.from({ length: 201 }, (_, i) =>
      writeFile(join(root, String(i).padStart(3, '0') + '.md'), 'value'),
    ),
  );
  const { paths, truncated } = await list();
  assert.equal(paths.length, 200);
  assert.equal(paths[0], 'SKILL.md');
  assert.equal(truncated, true);
  await assert.rejects(preview('200.md'), { code: 'file_not_found' });
});
