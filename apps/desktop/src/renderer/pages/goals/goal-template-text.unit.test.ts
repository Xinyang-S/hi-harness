import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fillGoalTemplate,
  writeGoalTemplate,
  readGoalTemplate,
  templateTextLimit,
} from './goal-template-text.js';

const example = {
  title: 'Check [[project]]',
  description: 'Read changes in [[project]].\nCollect [[日期]] notes.',
  rules: ['Ask before contacting [[project]].', 'Keep $1 and <b> literal.'],
};

test('clipboard round trip contains only name, description and rules', () => {
  const original = {
    ...example,
    account: 'personal',
    tasks: ['internal'],
    credentials: 'secret',
    schedule: 'monthly',
    projectPath: 'private',
    conversationId: 'chat',
  };
  const text = writeGoalTemplate(original);
  assert.ok(text);
  assert.deepEqual(JSON.parse(text), [
    'hh-goal/1',
    example.title,
    example.description,
    example.rules,
  ]);
  assert.equal(text.includes('personal'), false);
  assert.deepEqual(readGoalTemplate(text.replaceAll('\n', '\r\n')), {
    draft: example,
    keys: ['project', '日期'],
  });
  assert.equal(original.title, example.title);
});

test('rejects foreign versions, metadata, unbounded and malformed inputs', () => {
  const tuple = ['hh-goal/1', 'Name', 'Description', ['Rule']];
  for (const text of [
    '',
    'bad',
    JSON.stringify(example),
    JSON.stringify([tuple]),
    JSON.stringify([...tuple, { schedules: ['every minute'] }]),
    JSON.stringify(['hh-goal/2', ...tuple.slice(1)]),
    JSON.stringify([...tuple.slice(0, 3), ['x', false]]),
    JSON.stringify(['hh-goal/1', null, 'body', []]),
    JSON.stringify(['hh-goal/1', 'Name', 'body', {}]),
    JSON.stringify(['hh-goal/1', 'Name', 'body', new Array(21).fill('r')]),
    ' '.repeat(templateTextLimit) + JSON.stringify(tuple),
  ])
    assert.equal(readGoalTemplate(text), undefined);
});

test('each parameter is required, repeated values are literal and no recursive expansion occurs', () => {
  const parsed = readGoalTemplate(writeGoalTemplate(example)!);
  assert.ok(parsed);
  const values = new Map([
    ['project', '$& $1 🏡'],
    ['日期', '  明天  '],
  ]);
  assert.deepEqual(fillGoalTemplate(parsed, values), {
    title: 'Check $& $1 🏡',
    description: 'Read changes in $& $1 🏡.\nCollect 明天 notes.',
    rules: ['Ask before contacting $& $1 🏡.', example.rules[1]],
  });
  for (const value of ['', '  ', '[[project]]', '\u202ehidden', 'two\nlines', 'x'.repeat(161)]) {
    values.set('日期', value);
    assert.equal(fillGoalTemplate(parsed, values), undefined);
  }
  values.delete('日期');
  assert.equal(fillGoalTemplate(parsed, values), undefined);
});

test('bounds and control checks apply to the template and the filled goal', () => {
  const max = {
    title: 'x'.repeat(120),
    description: 'y'.repeat(1600),
    rules: new Array(20).fill('z'.repeat(2000)),
  };
  const parsed = readGoalTemplate(writeGoalTemplate(max)!);
  assert.ok(parsed);
  assert.deepEqual(fillGoalTemplate(parsed, new Map()), max);
  for (const draft of [
    { ...max, title: max.title + 'x' },
    { ...max, description: max.description + 'x' },
    { ...max, rules: [max.rules[0] + 'x'] },
    { ...max, rules: [''] },
    { ...max, title: 'a\nb' },
    { ...max, description: 'x\u0000y' },
    { ...max, title: '\ud800' },
    { ...max, rules: ['x\u202ey'] },
  ])
    assert.equal(writeGoalTemplate(draft), undefined);
  const expanded = readGoalTemplate(writeGoalTemplate(example)!);
  assert.ok(expanded);
  assert.equal(
    fillGoalTemplate(
      expanded,
      new Map([
        ['project', 'x'.repeat(119)],
        ['日期', 'soon'],
      ]),
    ),
    undefined,
  );
});

test('ambiguous delimiters and excessive parameters are rejected', () => {
  for (const title of [
    '[[abc',
    'abc]]',
    '[[[abc]]]',
    '[[ ]]',
    '[[x|y]]',
    '[[a.b]]',
    '[[123]]',
    '[[' + 'z'.repeat(33) + ']]',
    Array.from({ length: 9 }, (_, i) => '[[x' + i + ']]').join(' '),
  ]) {
    assert.equal(writeGoalTemplate({ ...example, title }), undefined, title);
  }
});

test('field names with built-in meanings are ordinary map keys', () => {
  const parsed = readGoalTemplate(
    writeGoalTemplate({ title: '[[constructor]]', description: '[[toString]]', rules: [] })!,
  );
  assert.ok(parsed);
  assert.equal(fillGoalTemplate(parsed, new Map()), undefined);
  assert.deepEqual(
    fillGoalTemplate(
      parsed,
      new Map([
        ['constructor', 'one'],
        ['toString', 'two'],
      ]),
    ),
    { title: 'one', description: 'two', rules: [] },
  );
});
