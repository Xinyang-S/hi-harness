import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createChatClient } from '../../packages/client-sdk/dist/index.js';
import { startRuntimeService, readConfig } from '../../apps/runtime-service/dist/index.js';
import { testDirectory } from '../support/test-directory.mjs';

test('an owner records one note across retries, a restart and closing the goal', async (t) => {
  const config = readConfig({
    HH_DATA_DIR: await testDirectory('hh-goal-notes-'),
    HH_PORT: '0',
    HH_ACCOUNTS_JSON: JSON.stringify(
      ['owner', 'other'].map((accountId) => ({
        tenantId: 'default',
        accountId,
        token: 'local-fixture-' + accountId,
      })),
    ),
  });
  let service = await startRuntimeService(config);
  t.after(() => service.stop());
  async function request(path, method = 'GET', body, expected = 200, account = 'owner') {
    const response = await fetch(service.url + path, {
      method,
      headers: {
        authorization: 'Bearer local-fixture-' + account,
        'content-type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const value = await response.json();
    assert.equal(response.status, expected, JSON.stringify(value));
    return value;
  }
  const client = createChatClient({ request });
  const goal = await client.followGoal({
    title: 'Review',
    description: 'Collect decisions',
    rules: [],
  });
  const id = goal.goalId;
  const path = '/v1/goals/' + id + '/progress';
  const payload = { note: '  Draft approved.  ', requestId: randomUUID() };
  const save = () => client.addGoalNote(id, payload.note, payload.requestId);
  for (const bad of [
    { note: '  ' },
    { note: 'a\nb' },
    { note: 'x'.repeat(201) },
    { requestId: 'invalid' },
    { goalId: id },
    { actor: { type: 'agent' } },
    { taskId: 'task' },
    { runId: 'run' },
    { kind: 'risk' },
    { attachments: [] },
  ])
    await request(path, 'POST', { ...payload, ...bad }, 400);
  await request(path, 'POST', payload, 404, 'other');
  const [first, again] = await Promise.all([save(), save()]);
  assert.deepEqual(first, again);
  assert.equal(first.goalId, id);
  assert.ok(first.progressId && first.recordedAt);
  assert.equal((await client.goal(id)).revision, goal.revision);
  assert.deepEqual(
    (await client.goalUpdatesFeedV2({ goalId: id })).items.map((item) => item.updateId),
    [first.progressId],
  );
  await request(path, 'POST', { ...payload, note: 'A different conclusion' }, 409);
  const second = await client.followGoal({
    title: 'Other',
    description: 'Different goal',
    rules: [],
  });
  await request('/v1/goals/' + second.goalId + '/progress', 'POST', payload, 409);
  await service.stop();
  service = await startRuntimeService(config);
  assert.deepEqual(await save(), first);
  const { items } = await client.progress(id, undefined, 20, 'goal_only');
  assert.equal(items.length, 1);
  assert.equal(items[0].summary, 'Draft approved.');
  assert.equal(items[0].actor.type, 'user');
  assert.equal(items[0].actor.id, goal.ownerPrincipalId);
  assert.equal(items[0].runId, undefined);
  const feed = await client.goalUpdatesFeedV2();
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].authoredByUser, true);
  assert.equal(feed.items[0].hasDetail, false);
  assert.equal((await client.goalUpdateDetailV2(first.progressId)).authoredByUser, true);
  assert.deepEqual(
    (await request('/v1/goal-updates/v2/feed', 'GET', undefined, 200, 'other')).items,
    [],
  );
  const state = '/v1/goals/' + id + '/state';
  const paused = await request(state, 'POST', { state: 'paused', expectedRevision: goal.revision });
  await client.addGoalNote(id, 'Review resumed next week.', randomUUID());
  await request(state, 'POST', { state: 'cancelled', expectedRevision: paused.revision });
  await request(path, 'POST', { ...payload, requestId: randomUUID() }, 409);
  assert.deepEqual(await save(), first);
  assert.equal((await client.goalUpdatesFeedV2({ goalId: id })).totalCount, 2);
});
