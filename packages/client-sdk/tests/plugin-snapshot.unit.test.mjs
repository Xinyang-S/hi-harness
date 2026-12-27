import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePluginSnapshot, pluginInventory, pluginSnapshotLimit } from '../dist/index.js';

function npm(id) {
  return {
    manifest: { id, version: '1.0.0-rc.2', name: 'Personal plugin' },
    packageName: '@example/' + id,
    desiredEnabled: true,
    removable: true,
    installationId: 'private-installation',
    config: { message: 'private-value' },
    grants: ['http:register'],
    details: { permissions: ['http:register'] },
    error: 'private details',
  };
}
const a = npm('a');
const b = npm('b');
const builtin = { manifest: { id: 'included', version: '1.0.0' } };
const trial = {
  ...npm('trial'),
  removable: false,
  developmentTrial: { sourceFingerprint: 'private-trial' },
};
const catalog = [b, builtin, a, { manifest: trial.manifest }];
const inventory = pluginInventory(catalog, [trial, a, b]);
const pin = { packageName: '@example/a', id: 'a', version: '1.0.0-rc.2', desiredEnabled: true };
const snapshot = (...plugins) => ({
  format: 'hi-harness/npm-plugins/v1',
  count: plugins.length,
  plugins,
});

test('snapshots contain only pinned npm identities and desired settings in stable order', () => {
  const value = inventory.snapshot;
  assert.deepEqual(value, snapshot(pin, { ...pin, packageName: '@example/b', id: 'b' }));
  assert.deepEqual(value, pluginInventory(catalog, [b, a, trial]).snapshot);
  assert.deepEqual(value, parsePluginSnapshot('\ufeff' + JSON.stringify(value) + '\r\n'));
  assert.deepEqual(inventory.compare(value), {
    matches: true,
    expectedCount: 2,
    installedCount: 2,
    differences: [],
  });
  assert.deepEqual(pluginInventory([builtin], []).snapshot, snapshot());
});

test('both sides must describe every npm installation exactly once', () => {
  for (const [entries, views] of [
    [catalog, [a]],
    [[a], [a, b]],
    [[a, a], [a]],
    [[a], [a, a]],
    [[a], [{ ...a, packageName: '@example/other' }]],
    [[a], [{ ...a, manifest: { id: 'a', version: '1.0.1' } }]],
    [[a], [{ ...a, desiredEnabled: undefined }]],
    [[a], [{ ...a, removable: false }]],
  ])
    assert.throws(() => pluginInventory(entries, views), /incomplete/);
});

test('distinguishes settings and version changes from missing, extra and conflicting plugins', () => {
  const missing = { ...pin, id: 'new', packageName: '@example/new' };
  const ref = snapshot({ ...pin, desiredEnabled: false }, missing);
  const result = inventory.compare(ref);
  assert.equal(result.matches, false);
  assert.deepEqual(
    result.differences.map((d) => d.status),
    ['changed', 'missing', 'extra'],
  );
  assert.equal(result.differences[0].installed.desiredEnabled, true);
  assert.equal(result.differences[0].expected.desiredEnabled, false);
  assert.equal(
    inventory.compare(snapshot({ ...pin, version: '2.0.0' })).differences[0].status,
    'changed',
  );
  for (const id of ['included', 'trial', 'a']) {
    const report = inventory.compare(snapshot({ ...missing, id }));
    assert.equal(report.differences[0].status, 'conflict');
    assert.equal(report.differences.filter((d) => d.status === 'extra').length, id === 'a' ? 1 : 2);
    assert.doesNotMatch(JSON.stringify(report), /private|http:register/);
  }
  const renamed = inventory.compare(snapshot({ ...pin, id: 'renamed' }));
  assert.equal(renamed.differences[0].status, 'conflict');
  assert.equal(renamed.differences[0].installed.id, 'a');
});

test('incomplete, oversized, ambiguous or non-portable input is rejected without an excerpt', () => {
  for (const text of [
    'private-value',
    JSON.stringify(snapshot(pin)).slice(0, -2),
    ' '.repeat(pluginSnapshotLimit) + JSON.stringify(snapshot()),
    ...[
      { ...snapshot(), format: 'other' },
      { ...snapshot(), count: 4 },
      { ...snapshot(), config: 'private-value' },
      snapshot(pin, { ...pin, id: 'other' }),
      snapshot(pin, { ...pin, packageName: 'another' }),
      ...[
        { version: 'latest' },
        { version: '*' },
        { id: 'Invalid ID' },
        { packageName: 'file:private-value' },
        { desiredEnabled: 'true' },
        { grants: [] },
        { config: {} },
      ].map((change) => snapshot({ ...pin, ...change })),
    ].map((value) => JSON.stringify(value)),
  ])
    assert.throws(() => parsePluginSnapshot(text), {
      message: 'Invalid or incomplete plugin snapshot',
    });
});
