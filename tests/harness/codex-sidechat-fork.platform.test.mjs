import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHarnessRuntime, runHarnessInference } from '@hi-harness/execution';
import { legacyMemoryGetDescription } from '../../apps/runtime-service/dist/bootstrap/memory/memory-get-description.js';
import { withMemoryRead } from '../../apps/runtime-service/dist/bootstrap/memory/memory-read.js';
import { createRuntimeHost } from '../../apps/runtime-service/dist/harnesses.js';
import { createRuntimeConversationService } from '../../packages/conversations/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';
import { createChatClient, createGatewayClient } from '../../packages/client-sdk/dist/index.js';
import { sendSyntheticResponse } from '../../packages/harness-adapter/tests/responses-fixture.mjs';

test(
  'fork a saved Codex reply through the Gateway and continue independently after restart',
  { skip: process.env.HH_NATIVE_CODEX !== '1', timeout: 90000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'hh-sidechat-fork-'));
    const requests = [];
    const server = createServer(async (req, res) => {
      if (!req.url.endsWith('/responses')) return res.writeHead(200).end('{}');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push(JSON.parse(Buffer.concat(chunks).toString()).input);
      const n = requests.length;
      sendSyntheticResponse(
        res,
        {
          type: 'message',
          id: 'msg-' + n,
          status: 'completed',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'answer-' + n, annotations: [] }],
        },
        'response-' + n,
      );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await rm(root, { recursive: true, force: true });
    });
    await writeFile(
      join(root, 'config.toml'),
      [
        'model="fixture"',
        'model_provider="fixture"',
        '[model_providers.fixture]',
        'name="fixture"',
        'base_url="http://127.0.0.1:' + server.address().port + '/v1"',
        'wire_api="responses"',
        'requires_openai_auth=false',
        'supports_websockets=false',
        '',
      ].join('\n'),
    );
    const context = {
      scope: { tenantId: 'test', accountId: 'test', agentId: 'test' },
      principalId: 'test',
      requestId: 'test',
      traceId: 'test',
    };
    const storage = await openSqliteStorage({ dataRoot: join(root, 'data') });
    const tools = withMemoryRead({ list: async () => [] }, () => undefined);
    const memoryGet = (await tools.list(context, 'native')).find(
      (tool) => tool.name === 'memory_get',
    );
    async function open(description = memoryGet.description) {
      const host = createRuntimeHost({
        bindRuntime: createHarnessRuntime,
        completeInference: runHarnessInference,
        storage,
        systemPrompt: '',
        profiles: [
          {
            profileId: 'codex',
            kind: 'codex',
            hostId: 'local',
            historySidechat: true,
            driver: {
              kind: 'codex',
              historyHome: root,
              options: { cwd: root, env: { ...process.env, CODEX_HOME: root }, model: 'fixture' },
            },
          },
        ],
        sidechatToolNames: ['memory_get'],
        tools: {
          list: async () => [{ ...memoryGet, description }],
          invoke: async () => assert.fail('unexpected tool'),
        },
      });
      const bundle = createRuntimeConversationService({
        storage,
        runtimes: host,
        runtimeProfileId: 'codex',
        pollIntervalMs: 15,
      });
      const gateway = await startGateway(
        { host: '127.0.0.1', port: 0 },
        {
          conversations: bundle.conversations,
          services: { conversations: bundle.chat },
          authenticate: async (token) =>
            token === 'different-principal' ? { ...context, principalId: 'other' } : context,
          status: { protocolVersion: 1, persistence: 'sqlite', execution: 'external' },
        },
      );
      const transport = createGatewayClient({
        baseUrl: gateway.url,
        token: 'isolated-sidechat-fork-test',
      });
      return {
        cli(...args) {
          return this.cliAs('isolated-sidechat-fork-test', ...args);
        },
        async cliAs(token, ...args) {
          const file = fileURLToPath(
            new URL('../../packages/client-sdk/dist/cli.js', import.meta.url),
          );
          const { stdout } = await promisify(execFile)(process.execPath, [file, 'chat', ...args], {
            env: {
              ...process.env,
              HH_URL: gateway.url,
              HH_API_TOKEN: token,
              HH_AGENT_ID: context.scope.agentId,
            },
            timeout: 20000,
          });
          return JSON.parse(stdout);
        },
        client: createChatClient({
          request: (path, method = 'GET', body) => transport.request(method, path, body),
        }),
        async close() {
          await gateway.close();
          await bundle.close();
          await host.close();
        },
      };
    }
    // Existing threads and their forks inherit the pre-upgrade tool declaration.
    let app = await open(legacyMemoryGetDescription);
    try {
      const { conversationId } = await app.client.createHistoryDraft('codex', randomUUID());
      await app.client.manageSidechats({ action: 'rename', conversationId, name: 'Original' });
      async function turn(id, text) {
        await app.client.send(id, text, randomUUID());
        await t.waitFor(
          async () => {
            assert.equal((await app.client.get(id)).status, 'succeeded');
          },
          { timeout: 10000, interval: 50 },
        );
        return app.client.get(id);
      }
      const first = await turn(conversationId, 'keep-this');
      const source = await turn(conversationId, 'original-only');
      const answer = first.messages.at(-1);
      assert.equal(answer.canFork, true);
      const pointArgs = ['fork-points', '--conversation', conversationId, '--limit', '2'];
      const recent = await app.cli(...pointArgs);
      assert.deepEqual(
        recent.points.map((point) => point.messageId),
        [source.messages.at(-1).id],
      );
      const earlier = await app.cli(...pointArgs, '--before-seq', String(recent.nextBeforeSeq));
      assert.deepEqual(
        earlier.points.map((point) => point.messageId),
        [answer.id],
      );
      assert.equal(earlier.points[0].preview, undefined);
      const input = {
        conversationId,
        messageId: answer.id,
        requestId: earlier.points[0].suggestedRequestId,
      };
      const cliFork = [
        'fork',
        '--conversation',
        conversationId,
        '--message',
        input.messageId,
        '--request-id',
        input.requestId,
      ];
      await assert.rejects(app.client.forkSidechat({ ...input, messageId: first.messages[0].id }));
      await assert.rejects(app.client.forkSidechat({ ...input, nativeSessionId: 'forged' }));
      const [fork, retry, cliReceipt] = await Promise.all([
        app.client.forkSidechat(input),
        app.client.forkSidechat(input),
        app.cli(...cliFork),
      ]);
      assert.equal(cliReceipt.status, 'forked');
      assert.equal(cliReceipt.conversationId, fork.conversationId);
      await assert.rejects(app.cliAs('different-principal', ...cliFork), (error) => {
        assert.equal(error.code, 1);
        const declined = JSON.parse(error.stdout);
        assert.equal(declined.status, 'access_denied');
        assert.equal(declined.conversationId, undefined);
        return true;
      });
      await assert.rejects(
        app.cli(
          'fork',
          '--conversation',
          fork.conversationId,
          '--message',
          answer.id,
          '--request-id',
          randomUUID(),
        ),
        (error) => {
          assert.equal(error.code, 1);
          assert.equal(JSON.parse(error.stdout).status, 'point_unavailable');
          return true;
        },
      );
      assert.equal(fork.conversationId, retry.conversationId);
      assert.equal(fork.title, 'Original (2)');
      assert.equal(fork.canSend, true);
      assert.equal((await app.client.get(conversationId)).canSend, true);
      assert.equal(fork.messages.at(-1).forkedFromConversationId, conversationId);
      assert.notEqual(fork.nativeSessionId, source.nativeSessionId);
      assert.deepEqual(
        fork.messages.map((m) => m.text),
        ['keep-this', 'answer-1'],
      );
      assert.equal(requests.length, 2);
      await app.close();
      app = await open();
      assert.equal((await app.client.forkSidechat(input)).conversationId, fork.conversationId);
      assert.deepEqual(await app.cli(...cliFork), cliReceipt);
      assert.equal((await app.client.sidechats()).sessions.length, 2);
      const next = await turn(fork.conversationId, 'branch-only');
      assert.deepEqual(
        next.messages.map((m) => m.text),
        ['keep-this', 'answer-1', 'branch-only', 'answer-3'],
      );
      assert.match(JSON.stringify(requests[2]), /keep-this/);
      assert.doesNotMatch(JSON.stringify(requests[2]), /original-only|answer-2/);
      assert.deepEqual((await app.client.get(conversationId)).messages, source.messages);
      const continued = await turn(conversationId, 'continue-original');
      assert.equal(continued.nativeSessionId, source.nativeSessionId);
      assert.match(JSON.stringify(requests[3]), /original-only/);
      assert.doesNotMatch(JSON.stringify(requests[3]), /branch-only/);
      const inherited = next.messages[1];
      assert.equal(inherited.canFork, true);
      const nested = await app.client.forkSidechat({
        conversationId: next.conversationId,
        messageId: inherited.id,
        requestId: randomUUID(),
      });
      assert.deepEqual(
        nested.messages.map((m) => m.text),
        ['keep-this', 'answer-1'],
      );
      assert.equal(nested.title, 'Original (3)');
      assert.equal(nested.messages.at(-1).forkedFromConversationId, fork.conversationId);
      assert.equal(next.messages[1].forkedFromConversationId, conversationId);
      assert.equal(next.messages.at(-1).forkedFromConversationId, undefined);
      await app.client.manageSidechats({
        action: 'rename',
        conversationId: fork.conversationId,
        name: '另一个方案',
      });
      const renamed = await app.client.get(fork.conversationId);
      assert.equal(renamed.title, '另一个方案');
      const rows = (await app.client.sidechats()).sessions;
      assert.equal(rows.find((row) => row.conversationId === fork.conversationId).canCopy, true);
      const latest = await app.client.forkSidechat({
        conversationId: fork.conversationId,
        requestId: randomUUID(),
      });
      assert.equal(latest.title, '另一个方案（2）');
      assert.equal(latest.canSend, true);
      assert.notEqual(latest.nativeSessionId, renamed.nativeSessionId);
      assert.deepEqual(
        latest.messages.map((m) => m.text),
        renamed.messages.map((m) => m.text),
      );
      assert.deepEqual(
        latest.messages
          .filter((m) => m.forkedFromConversationId)
          .map((m) => m.forkedFromConversationId),
        [fork.conversationId],
      );
      assert.equal(requests.length, 4);
      const immediate = await turn(latest.conversationId, 'without-restarting');
      assert.equal(immediate.messages.at(-1).text, 'answer-5');
      assert.match(JSON.stringify(requests[4]), /branch-only/);
      assert.doesNotMatch(JSON.stringify(requests[4]), /continue-original|original-only/);
      const cliBranch = await app.cli(
        'fork',
        '--conversation',
        source.conversationId,
        '--message',
        answer.id,
        '--request-id',
        randomUUID(),
      );
      assert.notEqual(cliBranch.conversationId, fork.conversationId);
      assert.deepEqual(
        (await app.client.get(cliBranch.conversationId)).messages.map((message) => message.text),
        ['keep-this', 'answer-1'],
      );
      assert.equal(requests.length, 5);
    } finally {
      await app.close();
      await storage.close();
    }
  },
);
