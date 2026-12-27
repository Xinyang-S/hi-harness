import assert from 'node:assert/strict';
import test from 'node:test';
import { pluginActivity } from '../dist/index.js';

const at = new Date(2000).toISOString();
const view = (id, diagnostics) => ({
  manifest: { id, name: 'private-name' },
  config: { message: 'private-value' },
  error: 'private-error',
  details: { diagnostics, history: ['private-history'] },
});
const event = (event, code) => ({ at, event, code, note: 'private-note' });

test('combines retained events newest first and preserves host order for timestamp ties', () => {
  const views = [
    view('beta', [
      { ...event('activate'), at: new Date(3000).toISOString() },
      event('rollback'),
      event('error', 'invalid_package'),
    ]),
    view('alpha', [event('error', 'http_failed'), event('revoke')]),
  ];
  const report = pluginActivity(views);
  assert.deepEqual(
    report.items.map((item) => item.event),
    ['activate', 'error', 'revoke', 'rollback', 'error'],
  );
  assert.equal(report.failures, 2);
  assert.deepEqual(pluginActivity(views, { pluginId: 'beta', event: 'error' }).items, [
    { at, event: 'error', pluginId: 'beta', code: 'invalid_package' },
  ]);
  assert.deepEqual(pluginActivity(views, { code: 'http_failed' }).items, [
    { at, event: 'error', pluginId: 'alpha', code: 'http_failed' },
  ]);
  assert.equal(pluginActivity(views, { pluginId: 'a' }).items.length, 0);
  assert.equal(pluginActivity(views, { event: 'disable', code: 'http_failed' }).items.length, 0);
  assert.doesNotMatch(JSON.stringify(report), /private/);
});

test('projects only known event types, canonical UTC dates, manifest IDs and host failure codes', () => {
  const report = pluginActivity([
    view('valid', [
      event('error', 'private-exception'),
      event('error', '__proto__'),
      event('update', 'http_failed'),
      event('toString'),
      event('private-event'),
      { ...event('disable'), at: '2026-02-30T00:00:00.000Z' },
      { ...event('activate'), at: 'private-date' },
      null,
    ]),
    view('bad/id', [event('disable')]),
    view('old'),
    view('empty', []),
  ]);
  assert.deepEqual(report, {
    items: [
      { pluginId: 'valid', at, event: 'error' },
      { pluginId: 'valid', at, event: 'error' },
      { pluginId: 'valid', at, event: 'update' },
    ],
    failures: 2,
    omitted: 5,
    unavailable: 2,
  });
});

test('caps entries per instance before filtering and counts coverage for the selected plugin', () => {
  const events = [...Array(20).fill(event('activate')), event('error', 'conflict')];
  const views = [view('beta', events), view('old')];
  const report = pluginActivity(views, { pluginId: 'beta', event: 'error' });
  assert.deepEqual(report, { items: [], failures: 0, omitted: 1, unavailable: 0 });
  assert.equal(pluginActivity(views).items.length, 20);
  assert.equal(events.length, 21);
});
