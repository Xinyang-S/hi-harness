import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAgentDirectory } from '../../packages/identity/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { testDirectory } from '../support/test-directory.mjs';

const context = {
  scope: { tenantId: 'tenant', accountId: 'first', agentId: 'main' },
  principalId: 'owner',
  requestId: 'test',
  traceId: 'test',
};

async function setup(t) {
  const directory = await testDirectory('reply-style-');
  const storage = await openSqliteStorage(join(directory, 'test.sqlite'));
  t.after(() => storage.close());
  return { storage, ...createAgentDirectory(storage) };
}

test('a reviewed style update is atomic, retryable and scoped to the selected assistant', async (t) => {
  const { changeReplyStyle, readReplyStyle } = await setup(t);
  const batch = {
    expected: {},
    changes: [
      { key: 'voice', value: 'friendly' },
      { key: 'emoji', value: 'more' },
    ],
  };
  const initial = { voice: 'friendly', emoji: 'more', visual: 'minimal' };
  await changeReplyStyle(context, { key: 'visual', value: 'minimal' });
  assert.deepEqual(await changeReplyStyle(context, batch), initial);
  assert.deepEqual(await changeReplyStyle(context, batch), initial);
  const other = { ...context, scope: { ...context.scope, agentId: 'other' } };
  assert.deepEqual(await readReplyStyle(other), {});
  const otherAccount = { ...context, scope: { ...context.scope, accountId: 'other' } };
  assert.deepEqual(await readReplyStyle(otherAccount), {});
  await changeReplyStyle(context, { key: 'emoji', value: 'every_sentence' });
  await assert.rejects(
    changeReplyStyle(context, {
      expected: initial,
      changes: [
        { key: 'voice', value: 'efficient' },
        { key: 'emoji', value: null },
      ],
    }),
    { code: 'conflict' },
  );
  const current = await readReplyStyle(context);
  assert.deepEqual(current, { ...initial, emoji: 'every_sentence' });
  assert.deepEqual(
    await changeReplyStyle(context, {
      expected: current,
      changes: [
        { key: 'voice', value: 'default' },
        { key: 'emoji', value: null },
        { key: 'visual', value: null },
      ],
    }),
    {},
  );
  assert.deepEqual(await readReplyStyle(context), {});
});

test('concurrent writers cannot silently overwrite the same setting', async (t) => {
  const { changeReplyStyle, readReplyStyle } = await setup(t);
  const choices = ['candid', 'friendly'];
  const outcomes = await Promise.allSettled(
    choices.map((value) =>
      changeReplyStyle(context, { expected: {}, changes: [{ key: 'voice', value }] }),
    ),
  );
  const winner = outcomes.findIndex((outcome) => outcome.status === 'fulfilled');
  assert.notEqual(winner, -1);
  assert.equal(outcomes[1 - winner].reason.code, 'conflict');
  assert.deepEqual(await readReplyStyle(context), { voice: choices[winner] });
});

test('a reviewed edit preserves future fields and refuses unknown values in edited fields', async (t) => {
  const { storage, changeReplyStyle } = await setup(t);
  const collection = 'agent_config_variables';
  const id = 'agent.main.expression_style';
  const value = { voice: 'future', future: { text: 'retain' } };
  await storage.transaction(context, (tx) =>
    tx.put(collection, { id, expectedRevision: null, value }),
  );
  await changeReplyStyle(context, { expected: {}, changes: [{ key: 'headings', value: 'more' }] });
  await assert.rejects(
    changeReplyStyle(context, { expected: {}, changes: [{ key: 'voice', value: 'efficient' }] }),
    { code: 'conflict' },
  );
  assert.deepEqual(await storage.readRecordValue(context, collection, id), {
    ...value,
    headings: 'more',
  });
});
