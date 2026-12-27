import assert from 'node:assert/strict';
import test from 'node:test';
import { settingsPlugin } from '../../plugins/channels/feishu/dist/settings.js';
import { messageLane } from '../../plugins/channels/feishu/dist/im-batch.js';
import { createMessagePriority } from '../../plugins/channels/feishu/dist/priority.js';
import { previewPriority } from '../../plugins/channels/feishu/dist/priority-decision.js';

const entries = [
  { type: 'person', id: 'sender', label: 'Same name' },
  { type: 'chat', id: 'group', label: 'Same name' },
  { type: 'rule', id: 'mention-me', label: 'Me' },
  { type: 'rule', id: 'mention-all', label: 'Everyone' },
];
const scenarios = [[], ['me'], ['all'], ['me', 'all']];
const tiers = ['normal', 'muted', 'attention'];
const base = { chat: null, person: null, change: null };

test('the settings bridge only dispatches previews to the Feishu connection', async () => {
  const routes = new Map();
  const calls = [];
  await settingsPlugin.create({
    http: {
      register(route) {
        routes.set(route.path, route);
      },
    },
    channels: {
      async request(...args) {
        calls.push(args);
        return { body: { items: [] } };
      },
    },
  });
  const route = routes.get('/message-priority/preview');
  assert.equal(route.method, 'POST');
  await assert.rejects(route.handle({ body: { connectionId: 'other', ...base } }), {
    code: 'invalid_request',
  });
  assert.deepEqual(await route.handle({ body: { connectionId: 'feishu', ...base } }), {
    body: { items: [] },
  });
  assert.deepEqual(calls, [
    ['feishu', 'POST', '/message-priority/preview', { query: {}, body: base }],
  ]);
});

test('the four previews agree with live collection across every priority and mute combination', () => {
  for (let n = 0; n < 81; n++) {
    const policy = { attention: [], muted: [] };
    const lanes = entries.map((entry, i) => {
      const lane = tiers[Math.floor(n / 3 ** i) % 3];
      if (lane !== 'normal') policy[lane].push(entry);
      return lane;
    });
    const { items } = previewPriority(policy, {
      ...base,
      person: lanes[0] === 'normal' ? null : 'sender',
      chat: lanes[1] === 'normal' ? null : 'group',
    });
    assert.deepEqual(
      items.map((row) => row.scenario),
      ['plain', 'mention-me', 'mention-all', 'both'],
    );
    for (const [i, mentions] of scenarios.entries()) {
      const mentionRules = mentions.map((name) => lanes[name === 'me' ? 2 : 3]);
      const matched = [...lanes.slice(0, 2), ...mentionRules];
      const expected = mentionRules.includes('attention')
        ? 'attention'
        : matched.includes('muted')
          ? 'muted'
          : matched.includes('attention')
            ? 'attention'
            : 'normal';
      assert.equal(items[i].current.lane, expected);
      assert.deepEqual(items[i].current, items[i].proposed);
      assert.equal(messageLane(policy, 'group', 'sender', mentions, 'me'), expected);
    }
  }
});

test('a hypothetical move explains the winning match without changing the checkpoint', async () => {
  let saved = { attention: [entries[0], entries[2]], muted: [entries[1], entries[3]] };
  let writes = 0;
  const before = structuredClone(saved);
  const { handleHttp } = createMessagePriority(
    {
      loadCheckpoint: async () => saved,
      saveCheckpoint: async (_, value) => {
        writes++;
        saved = value;
      },
    },
    'feishu',
    { tenantKey: 'tenant', appId: 'app', openId: 'me' },
  );
  const preview = async (body) =>
    (await handleHttp('POST', '/message-priority/preview', { body })).body;
  const input = { person: 'sender', chat: 'group', change: { field: 'chat', lane: 'normal' } };
  const { items } = await preview(input);
  assert.deepEqual(items[0].current, { lane: 'muted', reason: 'chat' });
  assert.deepEqual(items[0].proposed, { lane: 'attention', reason: 'person' });
  assert.deepEqual(items[2].proposed, { lane: 'muted', reason: 'mention-all' });
  assert.deepEqual(items[3].current, { lane: 'attention', reason: 'mention-me' });
  assert.ok(!JSON.stringify(items).includes('Same name'));
  const example = await preview({ ...base, change: { field: 'person', lane: 'muted' } });
  assert.equal(example.items[0].current.lane, 'normal');
  assert.equal(example.items[0].proposed.lane, 'muted');
  for (const invalid of [
    { ...base, unknown: true },
    { ...base, person: 'group' },
    { ...base, change: { field: 'person', lane: 'other' } },
  ])
    await assert.rejects(preview(invalid), { code: 'invalid_input' });
  assert.equal(writes, 0);
  assert.deepEqual(saved, before);
  await handleHttp('POST', '/message-priority/set', { body: { list: null, entry: entries[1] } });
  assert.equal(writes, 1);
  const after = await preview({ ...base, person: 'sender' });
  assert.deepEqual(
    after.items.map((row) => row.current),
    items.map((row) => row.proposed),
  );
});
