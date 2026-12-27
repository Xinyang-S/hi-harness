import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { testDirectory } from '../support/test-directory.mjs';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { goalReferenceSource } from '../../apps/runtime-service/dist/bootstrap/goals/goal-references.js';
import { createSessionReferenceService } from '../../packages/context/dist/index.js';
import { goalReferenceSourceId as sourceId } from '../../packages/contracts/dist/index.js';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { createGatewayClient, createChatClient } from '../../packages/client-sdk/dist/index.js';
import { writeFile } from 'node:fs/promises';

const scope = { tenantId: 'test', accountId: 'owner', agentId: 'default' };
const owner = { scope, principalId: 'one', requestId: 'test', traceId: 'test' };
const other = { ...owner, principalId: 'two' };
const input = {
  title: 'Release',
  description: 'Check QA',
  kind: 'ongoing',
  homeConversationId: 'home',
  ownerPrincipalId: 'one',
  rules: ['Private rule'],
};

test('goal references page visible literal matches and freeze a bounded excerpt of selected work', async (t) => {
  const dataRoot = await testDirectory('hh-goal-context-');
  const storage = await openSqliteStorage({ dataRoot });
  t.after(() => storage.close());
  const refs = createSessionReferenceService({
    root: join(dataRoot, 'references'),
    providers: async (context) => [goalReferenceSource(storage, context)],
  });
  assert.deepEqual(await refs.sources(owner), []);
  const selected = await storage.goals.create(scope, {
    ...input,
    description: '通过率 90%_OK ' + '🚀'.repeat(1500),
  });
  const id = selected.goalId;
  const hidden = await storage.goals.create(scope, { ...input, ownerPrincipalId: 'two' });
  for (let i = 0; i < 22; i++)
    await storage.goals.create(scope, {
      ...input,
      title: i % 2 ? 'Release' : 'Ops',
      description: 'Release checklist ' + i,
    });
  const first = await refs.list(owner, { sourceId, query: 'RELEASE' });
  assert.equal(first.items.length, 20);
  assert.ok(first.nextCursor);
  const second = await refs.list(owner, { sourceId, query: 'release', cursor: first.nextCursor });
  assert.equal(second.items.length, 3);
  assert.equal(second.nextCursor, undefined);
  const ids = new Set([...first.items, ...second.items].map((item) => item.id));
  assert.equal(ids.size, 23);
  assert.ok(ids.has(id));
  assert.ok(!ids.has(hidden.goalId));
  for (const query of ['%_', id, '通过率']) {
    assert.deepEqual(
      (await refs.list(owner, { sourceId, query })).items.map((item) => item.id),
      [id],
    );
  }
  assert.deepEqual((await refs.list(owner, { sourceId, query: "' OR 1=1 --" })).items, []);
  await assert.rejects(refs.prepare(owner, { sourceId, id: hidden.goalId }), { code: 'not_found' });
  await assert.rejects(refs.prepare(owner, { sourceId, url: 'https://example.invalid' }), {
    code: 'not_found',
  });
  const another = { ...owner, scope: { ...scope, agentId: 'other' } };
  await assert.rejects(refs.prepare(another, { sourceId, id }), { code: 'not_found' });
  for (let i = 0; i < 6; i++) {
    await storage.tasks.create(scope, {
      owner: { goalId: id },
      title: 'Open task ' + i,
      description: 'Private task description',
      worker: i === 0 ? 'human' : 'agent',
    });
    await storage.goalProgress.append(scope, {
      subject: { type: 'goal', id },
      operationId: 'report-' + i,
      summary: 'Progress ' + i,
      content: 'Private details',
      evidenceRefs: ['hidden.md'],
      actor: { type: 'agent', id: 'one' },
    });
  }
  const ref = await refs.prepare(owner, { sourceId, id });
  const { content } = await refs.preview(owner, ref.id);
  assert.match(content, /通过率 90%_OK/);
  assert.match(content, /human · open · Open task 0/);
  assert.equal(content.match(/Open task /g)?.length, 5);
  assert.equal(content.match(/Progress /g)?.length, 3);
  assert.match(content, /Progress 5/);
  assert.ok(ref.contextText.includes('Progress 5'));
  assert.doesNotMatch(content, /Progress 0|Private|hidden\.md|\uFFFD/);
  assert.ok(Array.from(content).length <= 3000);
  await assert.rejects(refs.preview(other, ref.id), { code: 'not_found' });
  await assert.rejects(refs.preview(another, ref.id), { code: 'not_found' });
  await storage.goals.update(scope, {
    goalId: id,
    expectedRevision: selected.revision,
    patch: { title: 'Updated title' },
  });
  const changed = await refs.prepare(owner, { sourceId, id });
  assert.notEqual(changed.id, ref.id);
  assert.match(changed.contextText, /Updated title/);
  assert.equal((await refs.preview(owner, ref.id)).content, content);
});

test('the stock service exposes goals through the existing reference picker without starting a harness', async (t) => {
  const root = await testDirectory('hh-reference-runtime-');
  const token = randomUUID();
  const runtimeConfigPath = join(root, 'runtime.json');
  await writeFile(
    runtimeConfigPath,
    JSON.stringify({
      profiles: [
        { kind: 'codex', profileId: 'codex', command: join(root, 'not-installed'), cwd: root },
      ],
    }),
  );
  const service = await startRuntimeService(
    readConfig(
      {},
      {
        version: 1,
        logLevel: 'silent',
        storage: { dataRoot: root },
        gateway: { port: 0 },
        accounts: [{ tenantId: 'test', accountId: 'owner', token }],
        runtimeConfigPath,
      },
    ),
  );
  t.after(() => service.stop());
  const gateway = createGatewayClient({ baseUrl: service.url, token });
  const client = createChatClient({
    request: (path, method = 'GET', body) => gateway.request(method, path, body),
  });
  assert.equal(
    (await client.referenceSources()).some((s) => s.id === sourceId),
    false,
  );
  const goal = await client.followGoal({
    title: 'Build notes',
    description: 'Prepare client guide',
    rules: ['Internal rule'],
  });
  assert.ok((await client.referenceSources()).some((s) => s.id === sourceId && s.searchable));
  const page = await client.referenceSessions({ sourceId, query: 'client guide' });
  assert.deepEqual(
    page.items.map((item) => item.id),
    [goal.goalId],
  );
  const ref = await client.prepareReference({ sourceId, id: goal.goalId });
  assert.match(ref.contextText, /Prepare client guide/);
  assert.doesNotMatch(ref.contextText, /Internal rule/);
  assert.match((await client.previewReference(ref.id)).content, /Build notes/);
});
