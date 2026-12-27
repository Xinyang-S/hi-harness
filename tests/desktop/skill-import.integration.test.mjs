import assert from 'node:assert/strict';
import test from 'node:test';
import { runtime, other } from '../support/npm-runtime.mjs';

const name = 'import-example';
const pkg = (text) => ({
  files: [
    { path: 'SKILL.md', text: '---\nname: ' + name + '\ndescription: example\n---\n' + text },
  ],
});

test('the desktop can review an import, cancel without installing, and replace the exact personal skill it reviewed', async (t) => {
  const service = await runtime(t);
  const chat = service.chat();
  const original = pkg('first');
  original.files.push({ path: 'notes/sample.md', text: 'old' });
  const candidate = pkg('second');

  const preview = await chat.reviewSkillImport(original);
  assert.equal(preview.name, name);
  assert.equal(preview.replaces, false);
  assert.deepEqual(preview.changes.added, ['SKILL.md', 'notes/sample.md']);
  assert.equal(
    (await chat.skills()).items.some((skill) => skill.name === name),
    false,
  );
  await assert.rejects(chat.installReviewedSkill(candidate, preview.revision), { status: 409 });
  await assert.rejects(service.chat(other).installReviewedSkill(original, preview.revision), {
    status: 409,
  });
  const first = await chat.installReviewedSkill(original, preview.revision);
  assert.equal(first.enabled, true);
  const next = await chat.reviewSkillImport(candidate);
  assert.equal(next.previous, original.files[0].text);
  assert.deepEqual(next.changes.removed, ['notes/sample.md']);
  assert.equal(next.currentSource, 'workspace');
  assert.deepEqual(next.changes.changed, ['SKILL.md']);
  assert.equal((await service.chat(other).reviewSkillImport(candidate)).previous, undefined);

  await chat.setSkillEnabled(name, false);
  await assert.rejects(chat.installReviewedSkill(candidate, next.revision), { status: 409 });
  assert.equal((await chat.skill(name, 'workspace')).text, original.files[0].text);
  const refreshed = await chat.reviewSkillImport(candidate);
  assert.equal(refreshed.disabled, true);
  const replacement = await chat.installReviewedSkill(candidate, refreshed.revision);
  assert.equal(replacement.enabled, false);
  assert.equal((await chat.skill(name, 'workspace')).text, candidate.files[0].text);
  const unchanged = await chat.reviewSkillImport(candidate);
  assert.deepEqual(unchanged.changes, {
    added: [],
    removed: [],
    changed: [],
    unchanged: ['SKILL.md'],
  });
});

test('review commands cannot also request installation, while legacy install clients still work', async (t) => {
  const service = await runtime(t);
  const client = service.chat();
  const command = (body) => service.gateway().request('POST', '/v1/chat/skills', body);
  const original = pkg('original');
  const { files } = original;
  for (const request of [
    { files, previewFiles: files },
    { previewFiles: [], reviewedFiles: files },
    { reviewedFiles: files },
    { reviewedFiles: files, expectedRevision: 'invalid' },
    { files, expectedRevision: 'a'.repeat(64) },
    { previewFiles: [...files, ...files] },
    { previewFiles: [...files, { path: '../bad', text: 'skip' }] },
    { previewFiles: [{ path: 'SKILL.md', text: 'missing frontmatter' }] },
  ])
    await assert.rejects(command(request), { status: 400 });
  assert.equal(
    (await client.skills()).items.some((s) => s.name === name),
    false,
  );
  assert.equal((await client.installSkill(original)).name, name);
  const official = await client.reviewSkillImport({
    files: [{ path: 'SKILL.md', text: files[0].text.replace(name, 'hh-goal') }],
  });
  assert.equal(official.currentSource, 'builtin');
  assert.equal(official.replaces, false);
});
