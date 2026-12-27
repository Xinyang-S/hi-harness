import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { createMemoryService } from '../../packages/memory/dist/generation.js';
import { createWorkMemorySync } from '../../apps/runtime-service/dist/bootstrap/memory/work-memory-sync.js';
import { testDirectory } from '../support/test-directory.mjs';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';

test(
  'Codex sync reviews only user text, persists across Runtime restarts and rejects stale approvals',
  { timeout: 75000 },
  async (t) => {
    const root = await testDirectory('work-memory-');
    const bridge = join(root, 'fixture.mjs');
    const runtimeConfigPath = join(root, 'profiles.json');
    const fixture = join(root, 'thread.json');
    await writeFile(
      bridge,
      `
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
createInterface({input:process.stdin}).on('line',line=>{
 const {method,id,params}=JSON.parse(line);
 if(id===undefined)return;
 const thread=JSON.parse(readFileSync(process.argv[2],'utf8'));
 const result=method==='initialize'?{userAgent:'codex/0.171.0'}:method==='thread/read'?{thread}:method==='thread/list'?{data:[thread],nextCursor:null}:{};
 process.stdout.write(JSON.stringify({id,result})+'\\n');
});
`,
    );
    const thread = {
      id: 'thread',
      source: 'cli',
      name: 'Synthetic work',
      cwd: root,
      updatedAt: 1799000000,
      turns: [
        {
          id: 'turn',
          startedAt: 1799000000,
          items: [
            {
              id: 'prompt',
              type: 'userMessage',
              content: [{ type: 'text', text: 'One private note' }],
            },
            { id: 'answer', type: 'agentMessage', text: 'Assistant response' },
            { id: 'tool', type: 'commandExecution', text: 'Tool output' },
          ],
        },
      ],
    };
    await writeFile(fixture, JSON.stringify(thread));
    await writeFile(
      runtimeConfigPath,
      JSON.stringify({
        profiles: [
          {
            profileId: 'test',
            kind: 'codex',
            cwd: root,
            codexHome: root,
            command: process.execPath,
            commandArgs: [bridge, fixture],
          },
        ],
      }),
    );
    const token = 'synthetic-work-memory-account-token';
    const config = readConfig(
      {},
      {
        version: 1,
        logLevel: 'silent',
        gateway: { host: '127.0.0.1', port: 0 },
        storage: { dataRoot: root },
        runtimeConfigPath,
        accounts: [{ tenantId: 'local', accountId: 'local-user', token, manageHarnesses: true }],
        agent: { config: { workspaceRoot: join(root, 'agents') } },
        memory: { enabled: true, graph: { enabled: false } },
      },
    );
    let service;
    t.after(async () => service?.stop());
    async function start(settings = config) {
      service = await startRuntimeService(settings);
      const gateway = createGatewayClient({ baseUrl: service.url, token });
      return createChatClient({
        request: (path, method = 'GET', body) => gateway.request(method, path, body),
      });
    }
    const previous = process.env.HH_MEMORY_SWEEP_SECONDS;
    process.env.HH_MEMORY_SWEEP_SECONDS = '10';
    t.after(() => {
      if (previous === undefined) delete process.env.HH_MEMORY_SWEEP_SECONDS;
      else process.env.HH_MEMORY_SWEEP_SECONDS = previous;
    });
    const client = await start();
    const sourceId = 'codex:test';
    const target = { sourceId, threadId: thread.id };
    const empty = await client.workMemorySync({ action: 'list' });
    assert.deepEqual(empty, { sources: [sourceId], rules: [] });
    const first = await client.workMemorySync({ action: 'preview', ...target });
    assert.equal(first.review.userMessages, 1);
    assert.doesNotMatch(JSON.stringify(first), /private note|Assistant response|Tool output/);
    thread.turns[0].items[0].content[0].text = 'Changed after review';
    await writeFile(fixture, JSON.stringify(thread));
    await assert.rejects(
      client.workMemorySync({
        action: 'enable',
        ...target,
        review: first.review.review,
        includeExisting: false,
      }),
    );
    const { review } = await client.workMemorySync({ action: 'preview', ...target });
    const [rule] = (
      await client.workMemorySync({
        action: 'enable',
        ...target,
        review: review.review,
        includeExisting: false,
      })
    ).rules;
    assert.equal(rule.title, thread.name);
    await t.waitFor(
      async () => {
        const [checked] = (await client.workMemorySync({ action: 'list' })).rules;
        assert.equal(checked.status, 'current');
        assert.equal(checked.processed, 0);
      },
      { timeout: 30000, interval: 400 },
    );
    const [paused] = (
      await client.workMemorySync({ action: 'pause', id: rule.id, revision: rule.revision })
    ).rules;
    assert.equal(paused.paused, true);
    await service.stop();
    service = undefined;
    const restarted = await start({ ...config, memory: { ...config.memory, enabled: false } });
    assert.deepEqual((await restarted.workMemorySync({ action: 'list' })).sources, []);
    await assert.rejects(restarted.workMemorySync({ action: 'preview', ...target }));
    assert.deepEqual((await restarted.workMemorySync({ action: 'list' })).rules, [paused]);
    assert.deepEqual(
      (
        await restarted.workMemorySync({
          action: 'revoke',
          id: paused.id,
          revision: paused.revision,
        })
      ).rules,
      [],
    );
  },
);

test('new Codex user text enters memory extraction with source evidence only once', async (t) => {
  const root = await testDirectory('work-memory-generation-');
  const storage = await openSqliteStorage({ dataRoot: root });
  t.after(() => storage.close());
  const context = {
    scope: { tenantId: 'tenant', accountId: 'owner', agentId: 'default' },
    principalId: 'owner',
    requestId: 'r',
    traceId: 't',
  };
  const target = { sourceId: 'codex:work', threadId: 'review' };
  let now = Date.parse('2026-11-01T11:00:00Z');
  const thread = {
    id: target.threadId,
    title: 'Migration review',
    messages: [{ id: 'm1', text: 'Private earlier note' }],
  };
  const note = 'The migration review starts on Tuesday morning.';
  const sources = [];
  const service = createMemoryService(storage, {
    model: 'fixture',
    contextWindow: 128000,
    async generate(_, request) {
      if (request.adjudication)
        return {
          output: {
            decision: 'keep',
            previousId: null,
            conflictMemoryIds: [],
            mergedExperience: null,
            reason: 'Direct evidence',
            importance: { relevance: 30, usefulness: 30, reason: 'Affects the upcoming review' },
          },
        };
      sources.push(...request.sessions);
      const [source] = request.sessions;
      return {
        output: {
          memories: [
            {
              key: 'review',
              type: 'observation',
              title: 'Migration review schedule',
              content: source.text,
              evidence: [{ sourceId: source.sourceId, quote: source.text }],
              certainty: 'reported',
              applicability: 'user',
              originalTime: null,
              occurredAt: null,
              validFrom: null,
              validTo: null,
              uncertainty: null,
            },
          ],
          supersede: [],
          conflicts: [],
          promote: [],
        },
      };
    },
  });
  const sync = createWorkMemorySync({
    storage,
    now: () => now,
    authorize: async () => {},
    canStart: async () => ({ allowed: true }),
    providers: () => [{ id: target.sourceId, readWorkMemory: async () => thread }],
    async generate(ctx, messages, signal) {
      await service.generate(
        ctx,
        {
          environment: {
            now: new Date(now).toISOString(),
            user: 'owner',
            timezone: 'UTC',
            goals: [],
          },
          sessions: [{ conversationId: messages[0].conversationId, messages }],
          events: [],
        },
        { signal },
      );
    },
  });
  const signal = new AbortController().signal;
  const { review } = await sync.manage(context, { action: 'preview', ...target });
  const [rule] = (
    await sync.manage(context, {
      action: 'enable',
      ...target,
      review: review.review,
      includeExisting: false,
    })
  ).rules;
  thread.messages.push({ id: 'm2', text: note });
  await sync.sweep(context, signal);
  now += 16 * 60000;
  await sync.sweep(context, signal);
  assert.deepEqual(
    sources.map((source) => source.text),
    [note],
  );
  assert.equal((await sync.manage(context, { action: 'list' })).rules[0].processed, 1);
  await sync.manage(context, { action: 'revoke', id: rule.id, revision: rule.revision });
  const [document] = await service.bySource(context, sources[0].sourceId);
  assert.equal(document.content, note);
  assert.equal(document.sources[0].sourceConversation.app, 'Codex');
  assert.equal(document.sources[0].sourceConversation.id, target.threadId);
  assert.equal(document.sources[0].sourceConversation.connectionId, target.sourceId);
  assert.notEqual(document.global, true);
  assert.equal(sources[0].preferenceEligible, false);
});
