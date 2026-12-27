import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { allowsFreshBackgroundTool } from '../../packages/contracts/dist/index.js';
import { createArtifactReviewTools } from '../../apps/runtime-service/dist/bootstrap/conversations/artifact-review.js';

const owner = {
  scope: { tenantId: 'local', accountId: 'one', agentId: 'pa' },
  principalId: 'one',
  requestId: 'req',
  traceId: 'trace',
};
const origin = {
  conversationId: 'main',
  runId: 'turn',
  permission: 'auto',
  trigger: { kind: 'human', messageId: 'human' },
};
const prepare = { action: 'prepare', artifactId: randomUUID(), constraints: 'Flag gaps only.' };
function fixture() {
  const state = {
    file: { kind: 'text', content: 'An independent claim.' },
    reads: 0,
    sources: [
      { profileId: 'one', kind: 'codex' },
      { profileId: 'two', kind: 'codex' },
    ],
    draft: {
      conversationId: 'task',
      purpose: 'history',
      profileId: 'two',
      kind: 'codex',
      permission: 'ask',
      messages: [],
    },
    created: [],
    sent: [],
  };
  const tools = createArtifactReviewTools(
    {
      mainConversation: async () => ({ conversationId: 'main' }),
      historySources: async () => state.sources,
      async createDraft(_ctx, profileId, id, permission) {
        state.created.push({ profileId, id, permission });
        return state.draft;
      },
      rename: async () => {},
      async append(_ctx, input, permission) {
        state.sent.push({ input, permission });
      },
    },
    async () => {
      state.reads++;
      return state.file;
    },
  );
  const run = async (input, from = origin, context = owner) =>
    (
      await tools.invoke(context, {
        name: 'artifact_review',
        callId: randomUUID(),
        runId: 'turn',
        origin: from,
        input,
      })
    ).output;
  async function assignment() {
    const plan = await run(prepare);
    assert.ok(!JSON.stringify(plan).includes('An independent claim.'));
    return {
      ...prepare,
      action: 'dispatch',
      candidate: plan.candidate,
      focus: 'Check limits.',
      role: 'Engineer',
      profileId: 'two',
    };
  }
  return { run, assignment, state };
}

test('unverified runs, background work, and non-Main origins never read an artifact', async () => {
  assert.equal(allowsFreshBackgroundTool('artifact_review'), false);
  const { state, run } = fixture();
  for (const from of [
    null,
    { ...origin, runId: 'other' },
    { ...origin, permission: undefined },
    { ...origin, trigger: undefined },
    { ...origin, trigger: { kind: 'session' } },
    { ...origin, goalSession: true },
    { ...origin, freshBackground: true },
    { ...origin, conversationId: 'other' },
  ]) {
    await assert.rejects(run(prepare, from), { code: 'forbidden' });
  }
  for (const fields of [
    { path: 'draft.md' },
    { role: 'Editor' },
    { action: 'dispatch' },
    { artifactId: 'any' },
    { constraints: ' ' },
    { permission: 'full' },
  ])
    await assert.rejects(run({ ...prepare, ...fields }), { code: 'invalid_request' });
  assert.equal(state.reads, 0);
});

test('only complete, bounded text previews qualify and encoded inputs cannot overflow', async () => {
  const { state, run, assignment } = fixture();
  for (const file of [
    { kind: 'link', url: 'https://example.org' },
    { kind: 'html', content: 'page' },
    { kind: 'unavailable' },
    { kind: 'text', content: '\0' },
    { kind: 'markdown', content: '🪐'.repeat(5121) },
  ]) {
    state.file = file;
    await assert.rejects(run(prepare), { code: 'invalid_request' });
  }
  state.file = { kind: 'text', content: '"'.repeat(17000) };
  await assert.rejects(run(await assignment()), { code: 'invalid_request' });
  assert.deepEqual(state.created, []);
});

test('a candidate cannot be applied to a different principal, assistant or file', async () => {
  const { run, assignment, state } = fixture();
  const command = await assignment();
  await assert.rejects(run(command, origin, { ...owner, principalId: 'other' }), {
    code: 'conflict',
  });
  await assert.rejects(
    run(command, origin, { ...owner, scope: { ...owner.scope, agentId: 'other' } }),
    { code: 'conflict' },
  );
  await assert.rejects(run({ ...command, artifactId: randomUUID() }), { code: 'conflict' });
  assert.equal(state.created.length, 0);
});

test('a removed, ambiguous or substituted profile never falls back to another reviewer', async () => {
  const { run, assignment, state } = fixture();
  const command = await assignment();
  const original = state.sources;
  state.sources = original.slice(0, 1);
  await assert.rejects(run(command), { code: 'unavailable' });
  state.sources = [...original, original[1]];
  await assert.rejects(run(command), { code: 'unavailable' });
  assert.equal(state.created.length, 0);
  state.sources = original;
  for (const invalid of [
    { permission: 'full' },
    { permission: undefined },
    { kind: 'pi' },
    { profileId: 'one' },
    { purpose: 'main' },
  ]) {
    const before = state.draft;
    state.draft = { ...before, ...invalid };
    await assert.rejects(run(command), { code: 'unavailable' });
    state.draft = before;
  }
  assert.equal(state.sent.length, 0);
  const result = await run(command);
  assert.equal(result.receipt.status, 'accepted');
  assert.ok(state.created.every((row) => row.profileId === 'two' && row.permission === 'ask'));
  assert.equal(state.sent[0].permission, 'ask');
});
