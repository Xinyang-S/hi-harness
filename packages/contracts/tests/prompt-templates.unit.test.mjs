import test from 'node:test';
import assert from 'node:assert/strict';
import { promptFields, fillPrompt, PromptTemplateChangeSchema } from '../dist/index.js';

test('named fields accept Unicode, keep first appearance and insert values literally once', () => {
  const text = '{{topic_1}} for {{读者}}\n{{topic_1}} {{a-b}}';
  assert.deepEqual(promptFields(text), ['topic_1', '读者', 'a-b']);
  const values = new Map([
    ['topic_1', '{{读者}} $&'],
    ['读者', '团队'],
    ['a-b', 'Friday'],
  ]);
  assert.equal(fillPrompt(text, values), '{{读者}} $& for 团队\n{{读者}} $& Friday');
  assert.equal(fillPrompt('No fields', new Map()), 'No fields');
  assert.equal(fillPrompt('{{absent}}', values), undefined);
  assert.equal(fillPrompt('{{topic_1}}', new Map([['topic_1', '  ']])), undefined);
  assert.deepEqual(promptFields('{{1st}} {{two words}} {{}}'), []);
});

test('template storage rejects client IDs on creation, hidden references, field values and unbounded drafts', () => {
  const input = {
    action: 'create',
    expectedRevision: 0,
    template: { name: 'Draft', text: '{{topic}}' },
  };
  const valid = (value) => PromptTemplateChangeSchema.safeParse(value).success;
  assert.ok(valid(input));
  assert.equal(valid({ ...input, id: 'injected' }), false);
  assert.equal(valid({ ...input, expectedRevision: -1 }), false);
  for (const change of [
    { name: 'a\nb' },
    { name: 'a'.repeat(65) },
    { text: '\ufffc' + 'a'.repeat(64) + '\ufffc' },
    { text: '\u0000' },
    { text: 'x'.repeat(4001) },
    { values: { topic: 'not saved' } },
  ]) {
    assert.equal(valid({ ...input, template: { ...input.template, ...change } }), false);
  }
});
