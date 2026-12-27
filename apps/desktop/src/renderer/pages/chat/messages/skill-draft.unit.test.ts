import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareSkillDocument } from './skill-draft.js';

const draft = {
  name: 'notes',
  description: 'Summarize: priorities #1',
  body: '- Reply\n  - Next step',
};

test('preview preserves Markdown exactly and keeps YAML punctuation inside the description', () => {
  const result = prepareSkillDocument({
    ...draft,
    name: ' notes ',
    description: 'Priorities: #1\nname: different',
  });
  assert.equal(result.name, 'notes');
  assert.equal(
    result.text,
    '---\nname: notes\ndescription: >-\n  Priorities: #1 name: different\n---\n\n' + draft.body,
  );
});

test('a personal skill needs a portable name, when-to-use guidance and a bounded document', () => {
  for (const name of ['', '-bad', 'Bad', 'foo/bar', 'con', 'com2', 'abc.xyz', 'a'.repeat(65)])
    assert.equal(prepareSkillDocument({ ...draft, name }).error, 'name');
  assert.equal(prepareSkillDocument({ ...draft, description: ' ' }).error, 'description');
  assert.equal(prepareSkillDocument({ ...draft, description: 'x'.repeat(1025) }).error, 'size');
  assert.equal(prepareSkillDocument({ ...draft, body: ' ' }).error, 'body');
  assert.equal(prepareSkillDocument({ ...draft, body: 'abc\0' }).error, 'body');
  assert.equal(prepareSkillDocument({ ...draft, body: '长'.repeat(45000) }).error, 'size');
  assert.equal(prepareSkillDocument({ ...draft, body: '"'.repeat(66000) }).error, 'size');
});
