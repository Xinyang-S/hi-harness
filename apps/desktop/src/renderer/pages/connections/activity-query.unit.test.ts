import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChannelConnectionView, EventRecord } from '@hi-harness/contracts';
import {
  activityExcerpt,
  activityQuery,
  activitySources,
  initialFilters,
  mergeActivityItems,
} from './activity-query.js';

function event(eventId: string, app: string, connectionId?: string): EventRecord {
  return {
    eventId,
    received: {
      event: {
        request_id: eventId,
        timestamp: '2026-12-12T14:00:00Z',
        client: { os: 'service', app, detail: connectionId ? { connection_id: connectionId } : {} },
        body: { subject: eventId, text: 'Launch report' },
      },
      receive_timestamp: '2026-12-12T14:00:01Z',
    },
    evaluation: null,
  };
}

test('date filters span a complete local day and preserve a literal query', () => {
  for (const [date, month, day] of [
    ['2026-03-08', 2, 8],
    ['2026-11-01', 10, 1],
  ] as const) {
    assert.deepEqual(
      activityQuery({
        text: '  交付 100%_Ready  ',
        source: 'app:mail',
        from: date,
        to: date,
      }),
      {
        query: '交付 100%_Ready',
        source: { app: 'mail' },
        from: new Date(2026, month, day).toISOString(),
        to: new Date(2026, month, day, 23, 59, 59, 999).toISOString(),
        limit: 25,
      },
    );
  }
  assert.equal(activityQuery(initialFilters), undefined);
  assert.equal(activityQuery({ ...initialFilters, text: '   ' }), undefined);
  assert.equal(activityQuery({ ...initialFilters, from: 'invalid' }), undefined);
  assert.equal(
    activityQuery({ ...initialFilters, from: '2026-11-01', to: '2026-10-31' }),
    undefined,
  );
  assert.deepEqual(activityQuery({ ...initialFilters, source: 'connection:mail' }), {
    source: { connectionId: 'mail' },
    limit: 25,
  });
});

test('named channels stay distinct from event apps and repeated records supply one option', () => {
  const item: ChannelConnectionView = {
    connectionId: 'mail',
    pluginId: 'webhook',
    state: 'connected',
    presentation: {
      userCreated: true,
      name: 'Delivery',
      description: '',
      summary: '',
      logo: '',
      sources: [],
      abilities: [],
      permissions: [],
    },
  };
  const inbox: ChannelConnectionView = {
    ...item,
    connectionId: 'inbox',
    pluginId: 'mail',
    presentation: {
      ...item.presentation,
      userCreated: false,
      sources: [{ id: 'mail-channel', eventApp: 'mail', name: 'Inbox', icon: 'mail' }],
    },
  };
  const sources = activitySources(
    [item, inbox],
    [
      event('one', 'webhook', 'mail'),
      event('two', 'mail'),
      event('three', 'local'),
      event('four', 'local'),
    ],
  );
  assert.deepEqual(Object.fromEntries(sources.map((source) => [source.value, source.label])), {
    'app:mail': 'Inbox',
    'connection:mail': 'Delivery',
    'app:local': 'local',
  });
});

test('a long displayed match preserves spelling and whole emoji at preview boundaries', () => {
  const text =
    'x'.repeat(450) + '🚀' + 'a'.repeat(35) + 'Atlas 100%_交付' + 'b'.repeat(71) + '🌍end';
  const item = { title: 'Daily', text, sender: 'Staff' };
  assert.deepEqual(activityExcerpt(item, 'atlas 100%_交付'), {
    before: '…🚀' + 'a'.repeat(35),
    match: 'Atlas 100%_交付',
    after: 'b'.repeat(71) + '🌍…',
  });
  assert.equal(activityExcerpt(item, 'staff')?.match, 'Staff');
  assert.equal(activityExcerpt(item, 'daily')?.match, 'Daily');
  assert.equal(activityExcerpt(item, 'private field'), undefined);
});

test('polling updates existing details without appending an older search hit to the live timeline', () => {
  const recent = event('one', 'chat');
  const old = event('old', 'mail');
  const older = event('older', 'mail');
  const refreshed = { ...old, expiredAt: '2026-12-26T14:00:00Z' };
  assert.deepEqual(mergeActivityItems([recent], [recent], [refreshed]), [recent]);
  assert.deepEqual(mergeActivityItems([old], [old, older], [refreshed]), [refreshed, older]);
  assert.deepEqual(mergeActivityItems([old], [], [refreshed]), [refreshed]);
});
