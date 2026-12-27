import assert from 'node:assert/strict';
import test from 'node:test';
import { pluginAccess } from '../dist/index.js';

const plugin = (id, capabilities, grants = capabilities, extra = {}) => ({
  manifest: {
    id,
    name: 'Private project',
    description: 'Internal context',
    version: '1.0.0',
    kind: 'extension',
    capabilities,
  },
  state: 'enabled',
  desiredEnabled: true,
  configurationSource: 'runtime',
  config: { personal: 'private-setting' },
  error: 'runtime-detail',
  installationId: 'private-installation',
  grants,
  storageCollections: [],
  routes: [{ method: 'GET', path: '/private-handler' }],
  ...extra,
});

test('access uses the manifest and host grants independently of the requested and actual plugin states', () => {
  const rows = pluginAccess([
    plugin('zulu', ['tools:register', 'hooks:listen'], ['hooks:listen', 'storage:read'], {
      state: 'error',
      details: { revoked: [], permissions: ['hooks:listen', 'storage:read'] },
    }),
    plugin('alpha', ['hooks:listen'], ['hooks:listen'], {
      state: 'registered',
      desiredEnabled: false,
      packageName: '@org/alpha',
    }),
  ]);
  assert.deepEqual(
    rows.map(({ permission, pluginId, status, source, state }) => [
      permission,
      pluginId,
      status,
      source,
      state,
    ]),
    [
      ['hooks:listen', 'alpha', 'granted', 'npm', 'registered'],
      ['hooks:listen', 'zulu', 'granted', 'bundled', 'error'],
      ['storage:read', 'zulu', 'grant-only', 'bundled', 'error'],
      ['tools:register', 'zulu', 'declared-only', 'bundled', 'error'],
    ],
  );
  assert.doesNotMatch(JSON.stringify(rows), /private|internal|runtime-detail/i);
});

test('each interception collection has its own entry and revocation always wins', () => {
  const view = plugin('audit', ['storage:intercept'], ['storage:intercept'], {
    packageName: '@org/audit',
    storageCollections: ['events', 'notes'],
    details: {
      permissions: [
        'storage:intercept:events',
        'storage:intercept:notes',
        'storage:intercept:tasks',
      ],
      revoked: ['storage:intercept:notes'],
      removedPermissions: ['storage:intercept:former'],
    },
  });
  const rows = pluginAccess([view]);
  assert.deepEqual(
    rows.map((row) => [row.permission, row.status]),
    [
      ['storage:intercept:events', 'granted'],
      ['storage:intercept:notes', 'revoked'],
      ['storage:intercept:tasks', 'declared-only'],
    ],
  );
  assert.equal(
    pluginAccess([plugin('unscoped', ['storage:intercept'])])[0].status,
    'declared-only',
  );
});

test('the channel registration requirement stays distinct from a Runtime grant', () => {
  const channel = plugin('adapter', ['http:register'], ['http:register'], {
    packageName: '@org/adapter',
    details: { permissions: ['channel:register', 'http:register'], revoked: [] },
  });
  channel.manifest.kind = 'channel';
  assert.deepEqual(
    pluginAccess([channel]).map((row) => [row.permission, row.source, row.status]),
    [
      ['channel:register', 'npm', 'package'],
      ['http:register', 'npm', 'granted'],
    ],
  );
});

test('a trial with a package name never looks installed or discloses its source fingerprint', () => {
  const trial = plugin('trial', ['http:register'], ['http:register'], {
    packageName: '@org/panel',
    developmentTrial: { sourceFingerprint: 'private-trial' },
    details: {
      permissions: ['http:register'],
      revoked: [],
      diagnostics: [{ code: 'private-details' }],
    },
  });
  const rows = pluginAccess([trial]);
  assert.equal(rows[0].source, 'trial');
  assert.doesNotMatch(JSON.stringify(rows), /private/);
  assert.deepEqual(pluginAccess([plugin('idle', [])]), []);
});
