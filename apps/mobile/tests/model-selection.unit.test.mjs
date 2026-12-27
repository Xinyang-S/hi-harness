import test from 'node:test';
import assert from 'node:assert/strict';
import {
  catalogModel,
  chooseDraftModel,
  modelIdentity,
  modelLevels,
  modelMatches,
  modelSelection,
} from '../dist/features/chat/model-selection.js';

const personal = {
  id: 'same',
  name: 'Research',
  provider: 'demo',
  accountProviderId: 'home',
  sourceName: 'Personal',
  source: 'native',
  isDefault: true,
};
const work = {
  ...personal,
  accountProviderId: 'work',
  sourceName: 'Team',
  isDefault: false,
  reasoningEfforts: ['low', 'medium', 'high', 'high', 'custom_2', 'unsupported level'],
  defaultReasoningEffort: 'medium',
  budgetLabel: 'Daily limit',
};
const configuration = {
  id: 'same',
  name: 'Research',
  provider: 'demo',
  configurationId: 'cc588299-461f-44df-a037-3ebb7cdd8f33',
  source: 'custom',
};

test('same-name models stay distinct across accounts, providers and custom configurations', () => {
  const items = [personal, work, configuration, { ...work, provider: 'other' }];
  assert.equal(new Set(items.map(modelIdentity)).size, 4);
  assert.equal(catalogModel(items, modelSelection(work, 'high')), work);
  assert.equal(chooseDraftModel(items)?.model, personal);
  assert.deepEqual(chooseDraftModel(items, modelSelection(configuration))?.selection, {
    id: 'same',
    provider: 'demo',
    configurationId: configuration.configurationId,
  });
  assert.deepEqual(
    items.filter((m) => modelMatches(m, ' TEAM ')),
    [work, items[3]],
  );
  assert.ok(modelMatches(work, 'custom_2'));
  assert.ok(modelMatches(configuration, 'cc588299'));
});

test('only advertised effort choices enter the execution request and following the default omits effort', () => {
  assert.deepEqual(modelLevels(work), ['low', 'medium', 'high', 'custom_2']);
  const base = { id: 'same', provider: 'demo', accountProviderId: 'work' };
  assert.deepEqual(modelSelection(work, 'medium'), { ...base, reasoningEffort: 'medium' });
  assert.deepEqual(modelSelection({ ...work, reasoningEffort: 'high' }), base);
  assert.deepEqual(modelSelection(work, 'default'), base);
  assert.deepEqual(modelSelection(work, 'custom_2'), { ...base, reasoningEffort: 'custom_2' });
  assert.equal(modelSelection(work, 'max'), undefined);
  assert.equal(modelSelection(personal, 'medium'), undefined);
  const variant = { ...personal, id: 'research-high', name: 'Research (High)' };
  assert.deepEqual(modelLevels(variant), []);
  assert.equal(modelSelection(variant).id, 'research-high');
});

test('a stale or unavailable choice never falls through to another account or effort', () => {
  const picked = modelSelection(work, 'high');
  const blocked = { ...work, available: false, unavailableReason: 'Limit reached' };
  assert.equal(chooseDraftModel([personal], picked), undefined);
  assert.equal(chooseDraftModel([personal, blocked], picked), undefined);
  assert.equal(
    chooseDraftModel([personal, { ...work, reasoningEfforts: ['low'] }], picked),
    undefined,
  );
  assert.equal(chooseDraftModel([blocked]), undefined);
  assert.equal(chooseDraftModel([blocked, configuration])?.model, configuration);
});
