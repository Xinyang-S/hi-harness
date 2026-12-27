import assert from 'node:assert/strict';
import test from 'node:test';
import { runtime, other } from '../support/npm-runtime.mjs';

test('the desktop can read selected supporting files of a disabled skill in this assistant only', async (t) => {
  const service = await runtime(t);
  const chat = service.chat();
  const name = 'summarize-meeting';
  const main =
    '---\nname: ' + name + '\ndescription: meeting notes\n---\nRead templates/report.md first.';
  const script = '<script>document.title="should be literal text"</script>';
  await chat.installSkill({
    files: [
      { path: 'SKILL.md', text: main },
      { path: 'templates/report.md', text: 'Outline' },
      { path: 'scripts/example.html', text: script },
    ],
  });
  await chat.setSkillEnabled(name, false);
  assert.deepEqual(await chat.skillFiles(name, 'workspace'), {
    paths: ['SKILL.md', 'scripts/example.html', 'templates/report.md'],
    truncated: false,
  });
  assert.deepEqual(await chat.skillFile(name, 'workspace', 'templates/report.md'), {
    text: 'Outline',
  });
  assert.deepEqual(await chat.skillFile(name, 'workspace', 'scripts/example.html'), {
    text: script,
  });
  assert.equal((await chat.skills()).items.find((item) => item.name === name).enabled, false);
  await assert.rejects(service.chat(other).skillFiles(name, 'workspace'), { status: 404 });
  await assert.rejects(service.chat(other).skillFile(name, 'workspace', 'templates/report.md'), {
    status: 404,
  });
  await assert.rejects(chat.skillFiles(name, 'builtin'), { status: 404 });
  await assert.rejects(chat.skillFile(name, 'workspace', 'missing.txt'), { status: 404 });
  await chat.deleteSkill(name, 'workspace');
  await assert.rejects(chat.skillFile(name, 'workspace', 'templates/report.md'), { status: 404 });
});

test('the files API requires an unambiguous registered source and a single relative path', async (t) => {
  const service = await runtime(t);
  const gateway = service.gateway();
  const path = '/v1/chat/skills/hh-goal/files';
  for (const body of [
    {},
    { source: '' },
    { source: 'other' },
    { source: ['workspace', 'builtin'] },
    { source: 'builtin', path: '' },
    { source: 'builtin', path: 'SKILL.md', enabled: true },
    { source: 'builtin', path: ['SKILL.md', 'other.md'] },
    { source: 'builtin', path: 'a'.repeat(513) },
  ])
    await assert.rejects(gateway.request('POST', path, body), { status: 400 });
  await assert.rejects(gateway.request('POST', path + '?source=workspace', { source: 'builtin' }), {
    status: 400,
  });
  const chat = service.chat();
  const inventory = await chat.skillFiles('hh-goal', 'builtin');
  assert.ok(inventory.paths.includes('playbooks/start.md'));
  assert.ok((await chat.skillFile('hh-goal', 'builtin', 'playbooks/start.md')).text.length > 0);
  await assert.rejects(chat.skillFile('hh-goal', 'builtin', '../other/SKILL.md'), { status: 400 });
});
