import assert from 'node:assert/strict';
import test from 'node:test';
import type { IdeaView } from '@hi-harness/contracts';
import {
  canSaveIdea,
  changeSavedIdea,
  ideaIdentity,
  readSavedIdeas,
  savedIdeaViews,
  savedIdeasKey,
} from './saved-ideas.js';

const idea: IdeaView = {
  pluginId: 'planning',
  activationId: 'temporary',
  id: 'release',
  placements: ['ideas'],
  icon: 'calendar',
  order: 1,
  defaultLocale: 'en',
  copy: { title: 'Private launch', description: 'Prepare a release.' },
};
const other = { ...idea, pluginId: 'work' };
const scope = JSON.stringify(['tenant', 'first', 'assistant']);
function storage() {
  const entries = new Map<string, string>();
  return {
    getItem(key: string) {
      return entries.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      entries.set(key, value);
    },
  };
}

test('saved ideas persist only stable plugin and idea IDs on this account and assistant', () => {
  const local = storage();
  changeSavedIdea(local, scope, idea, true);
  assert.equal(local.getItem(savedIdeasKey(scope)), '[["planning","release"]]');
  assert.deepEqual(readSavedIdeas(local, scope), [ideaIdentity(idea)]);
  for (const key of [
    ['other', 'first', 'assistant'],
    ['tenant', 'second', 'assistant'],
    ['tenant', 'first', 'another'],
  ]) {
    assert.deepEqual(readSavedIdeas(local, JSON.stringify(key)), []);
  }
});

test('saving and removing are idempotent across windows and preserve other plugins with identical titles', () => {
  const local = storage();
  changeSavedIdea(local, scope, idea, true);
  changeSavedIdea(local, scope, other, true);
  changeSavedIdea(local, scope, other, true);
  assert.deepEqual(savedIdeaViews(readSavedIdeas(local, scope), [idea, other]), [other, idea]);
  changeSavedIdea(local, scope, idea, false);
  changeSavedIdea(local, scope, idea, false);
  assert.deepEqual(savedIdeaViews(readSavedIdeas(local, scope), [other, idea]), [other]);
});

test('the current gallery supplies the text and activation, disabled entries cannot be reopened', () => {
  const keys = [ideaIdentity(idea)];
  const updated = { ...idea, activationId: 'new', copy: { ...idea.copy, title: 'Launch plan' } };
  assert.deepEqual(savedIdeaViews(keys, []), []);
  assert.deepEqual(savedIdeaViews(keys, [other]), []);
  assert.deepEqual(savedIdeaViews(keys, [updated]), [updated]);
});

test('connection shortcuts, plugin selectors, forms and non-gallery prompts do not become drafts', () => {
  const invalid: IdeaView[] = [
    { ...idea, action: { kind: 'navigate', target: 'connections' } },
    { ...idea, selector: 'picker' },
    { ...idea, form: 'github-pr-review' },
    { ...idea, form: 'goal' },
    { ...idea, placements: ['inspiration'] },
  ];
  for (const item of invalid) {
    assert.equal(canSaveIdea(item), false);
    assert.deepEqual(savedIdeaViews([ideaIdentity(item)], [item]), []);
    assert.throws(() => changeSavedIdea(storage(), scope, item, true));
  }
});

test('malformed data and storage failures never report a successful change', () => {
  const local = storage();
  for (const raw of ['{}', '[["plugin",42]]', '[["a","b","private"]]', '[']) {
    local.setItem(savedIdeasKey(scope), raw);
    assert.throws(() => changeSavedIdea(local, scope, idea, true));
    assert.equal(local.getItem(savedIdeasKey(scope)), raw);
  }
  assert.throws(
    () =>
      changeSavedIdea(
        {
          getItem: () => null,
          setItem() {
            throw Error('full');
          },
        },
        scope,
        idea,
        true,
      ),
    /full/,
  );
});
