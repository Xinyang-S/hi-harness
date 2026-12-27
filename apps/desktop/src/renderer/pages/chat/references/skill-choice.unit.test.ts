import assert from 'node:assert/strict';
import test from 'node:test';
import type { SkillSummary } from '@hi-harness/client-sdk';
import { t } from '../../../i18n/locale.js';
import { referenceToken } from './reference-draft.js';
import {
  availableSkills,
  filterSkills,
  selectionIsCurrent,
  skillRequest,
  insertSkillRequest,
} from './skill-choice.js';

const memo: SkillSummary = {
  name: 'daily-memo',
  displayName: '每日备忘',
  description: 'Summarize meeting notes',
  source: 'workspace',
  enabled: true,
};
const notes: SkillSummary = {
  name: 'notes',
  description: 'Prepare a meeting agenda',
  source: 'builtin',
  enabled: true,
};

test('the skill menu only offers enabled names that cannot inject draft reference markers', () => {
  const items = availableSkills([
    memo,
    { ...notes, enabled: false },
    { ...notes, overridden: true },
    { ...notes, name: referenceToken('a'.repeat(64)) },
    { ...notes, name: 'hidden\nline' },
    { ...notes, name: '\u202Ehidden' },
    notes,
  ]);
  assert.deepEqual(items, [memo, notes]);
  assert.deepEqual(filterSkills(items, '备忘  SUMMARIZE'), [memo]);
  assert.deepEqual(filterSkills(items, 'notes agenda'), [notes]);
  const goal = { ...notes, name: 'hh-goal' };
  assert.deepEqual(filterSkills([goal, notes], t('settings.skills.goalSkillDescription')), [goal]);
  assert.deepEqual(filterSkills(items, 'absent'), []);
});

test('confirmation catches replaced, renamed, missing and disabled entries after filtering', () => {
  const selected = [notes, memo];
  assert.ok(selectionIsCurrent(selected, [memo, notes]));
  for (const change of [
    { source: 'other' },
    { enabled: false },
    { description: 'new' },
    { displayName: 'new' },
    { name: 'new' },
  ]) {
    assert.ok(!selectionIsCurrent(selected, availableSkills([memo, { ...notes, ...change }])));
  }
  assert.ok(!selectionIsCurrent(selected, [memo]));
});

test('the draft preview uses exact names in selection order and leaves other metadata behind', () => {
  const text = skillRequest([notes, memo]);
  assert.ok(text.includes('"notes"') && text.indexOf('"daily-memo"') > text.indexOf('"notes"'));
  assert.ok(!text.includes(memo.displayName!) && !text.includes(memo.description));
  assert.ok(!text.includes(notes.source) && !text.includes(notes.description));
});

test('insertion removes only the active marker and preserves adjacent references and caret position', () => {
  const token = referenceToken('a'.repeat(64));
  const text = skillRequest([memo]);
  const before = 'Review ' + token + ' ';
  const next = insertSkillRequest(before + '@now', before.length, before.length + 1, text);
  assert.deepEqual(next, { draft: before + text + ' now', caret: before.length + text.length + 1 });
  assert.deepEqual(insertSkillRequest('More\n', 4, 4, text), {
    draft: 'More ' + text + '\n',
    caret: 5 + text.length,
  });
  assert.deepEqual(insertSkillRequest('', 0, 0, text), {
    draft: text + ' ',
    caret: text.length + 1,
  });
});
