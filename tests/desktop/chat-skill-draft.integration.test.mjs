import assert from 'node:assert/strict';
import test from 'node:test';
import { runtime, other } from '../support/npm-runtime.mjs';
import { prepareSkillDocument } from '../../apps/desktop/dist/renderer/pages/chat/messages/skill-draft.js';

const build = (name = 'meeting-notes', body = '## Decisions\n- List owners and deadlines.') =>
  prepareSkillDocument({ name, body, description: 'Summarize: #1\nname: not-the-name' });

test('only the reviewed document reaches a new personal skill and another create never replaces it', async (t) => {
  const service = await runtime(t);
  const chat = service.chat();
  const { name, text } = build();
  const created = await chat.createPersonalSkill(name, text);
  assert.equal(created.name, name);
  assert.equal(created.source, 'workspace');
  assert.equal(created.enabled, true);
  assert.equal(created.description, 'Summarize: #1 name: not-the-name');
  assert.equal((await chat.skill(name, 'workspace')).text, text);
  assert.equal(
    (await service.chat(other).skills()).items.some((skill) => skill.name === name),
    false,
  );
  await chat.setSkillEnabled(name, false);
  await assert.rejects(chat.createPersonalSkill(name, build(name, 'different').text), {
    status: 409,
  });
  const original = (await chat.skills()).items.find((item) => item.name === name);
  assert.equal(original.enabled, false);
  assert.equal((await chat.skill(name, 'workspace')).text, text);
  await assert.rejects(chat.createPersonalSkill('hh-goal', build('hh-goal').text), { status: 409 });
  assert.equal(
    (await chat.skills()).items.some(
      (item) => item.name === 'hh-goal' && item.source === 'workspace',
    ),
    false,
  );
});

test('concurrent creation has one winner and malformed commands write nothing', async (t) => {
  const service = await runtime(t);
  const chat = service.chat();
  const { name, text } = build();
  await assert.rejects(chat.createPersonalSkill('different', text), { status: 400 });
  await assert.rejects(
    chat.createPersonalSkill(name, text.replace('Summarize', 'x'.repeat(66_000))),
    { status: 400 },
  );
  await assert.rejects(chat.createPersonalSkill(name, 'no front matter'), { status: 400 });
  await assert.rejects(chat.createPersonalSkill(name, text + 'a'.repeat(128 * 1024)), {
    status: 400,
  });
  await assert.rejects(
    service
      .gateway()
      .request('POST', '/v1/chat/skills/' + name + '/create', { text, replace: true }),
    { status: 400 },
  );
  assert.equal(
    (await chat.skills()).items.some((skill) => skill.name === name),
    false,
  );
  const choices = [build(name, 'first').text, build(name, 'second').text];
  const results = await Promise.allSettled(
    choices.map((candidate) => chat.createPersonalSkill(name, candidate)),
  );
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.find((result) => result.status === 'rejected').reason.status, 409);
  assert.equal(
    (await chat.skill(name, 'workspace')).text,
    choices[results.findIndex((result) => result.status === 'fulfilled')],
  );
});
