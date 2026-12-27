import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createChannelHost } from '../../packages/channel-host/dist/index.js';
import { startGateway } from '../../packages/gateway/dist/index.js';
import { createGatewayClient, createChatClient } from '../../packages/client-sdk/dist/index.js';
import { createEventService } from '../../packages/events/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';
import { createSourceToolService } from '../../packages/tools/dist/index.js';
import { channelPlugin } from '../../plugins/channels/feishu/dist/index.js';
import { cliFixture, cliName } from '../support/cli-fixture.mjs';

test('coordinate a Feishu release through chats, the watched plan and email', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hh-feishu-tools-'));
  const cliPath = join(root, cliName('lark-cli'));
  const script = join(root, 'cli.mjs');
  await cp(new URL('../fixtures/feishu-cli.mjs', import.meta.url), script);
  await writeFile(
    cliPath,
    await cliFixture(`import(${JSON.stringify(pathToFileURL(script).href)})`),
    { mode: 0o700 },
  );
  const scenario = async (state) => {
    await writeFile(join(root, 'next.json'), JSON.stringify({ record: true, ...state }));
    await rename(join(root, 'next.json'), join(root, 'scenario.json'));
  };
  const commands = async (action) =>
    (await readFile(join(root, 'commands.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((args) => args[1] === action);
  const storage = await openSqliteStorage({ dataRoot: root });
  const events = createEventService({ storage });
  const deployment = await channelPlugin.configure({ cliPath }, { baseDirectory: root });
  const host = createChannelHost({
    storage,
    channels: [deployment.registration],
    ingest: events.ingest,
    ingestBatch: events.ingestBatch,
    searchEvents: events.search,
  });
  const tools = createSourceToolService(events, host);
  t.after(async () => {
    await host.close();
    await deployment.close();
    await storage.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const context = (accountId, agentId = 'pa') => ({
    principalId: accountId,
    scope: { tenantId: 'team', accountId, agentId },
    requestId: 'release',
    traceId: 'release',
  });
  const owner = context('product');
  const run = async (name, input = {}, who = owner) =>
    (
      await tools.invoke(who, {
        name: 'feishu_' + name,
        runId: 'manual',
        origin: {
          runId: 'manual',
          conversationId: 'main',
          trigger: { kind: 'human', messageId: 'request' },
        },
        input: { connectionId: 'feishu', ...input },
        callId: 'call',
      })
    ).output;
  const manage = async (who, path, body) =>
    (await host.request(who, 'feishu', body ? 'POST' : 'GET', path, { query: {}, body })).body;
  async function until(read, done) {
    const end = Date.now() + 15000;
    while (Date.now() < end) {
      const result = await read();
      if (done(result)) return result;
      await delay(50);
    }
    assert.fail('Feishu authorization timed out');
  }
  async function connect(who) {
    for (const expected of ['continue', 'ready']) {
      const { flow } = await host.beginConnection(who, 'feishu');
      assert.equal(
        await until(
          () => host.authorizationStatus(who, flow.flowId),
          (s) => s !== 'pending',
        ),
        expected,
      );
    }
  }
  async function set(feature, enabled = true, who = owner) {
    const state = await manage(who, '/permissions/set', { feature, enabled });
    return state.authorizationUrl
      ? until(
          () => manage(who, '/permissions'),
          (r) => !r.authorizationUrl,
        )
      : state;
  }
  const records = async (who = owner) =>
    (await events.list(who, { limit: 100 })).items.map((r) => r.received.event);
  const mailSubjects = async (who = owner) =>
    (await records(who)).filter((e) => e.client.app === 'feishu.mail').map((e) => e.body.subject);
  const sync = (who = owner, group) => host.sync(who, 'feishu', group);
  const url = 'https://example.feishu.cn/docx/Doc123';
  const chat = {
    target: 'oc_group',
    text: '@发布组 周五 18:00 上线，请在 17:30 前完成回归。',
    idempotencyKey: 'release',
  };
  const mail = {
    to: ['qa@example.com'],
    cc: ['pm@example.com'],
    subject: '周五发版确认',
    text: '请在 17:30 前回复回归结果。',
    idempotencyKey: 'release',
  };
  await scenario({});
  await connect(owner);
  const names = (await tools.list(owner)).map((t) => t.name).filter((n) => n.startsWith('feishu_'));
  assert.equal(names.length, 8);
  const group = (await run('chat_list')).chats.find((c) => c.name === '测试项目组');
  assert.equal(
    (await run('chat_messages', { chatId: group.chat_id })).messages[0].text,
    '原定周四交付',
  );
  assert.equal((await run('doc_read', { node: url })).text, '截止周四');
  await sync();
  assert.equal((await commands('+triage')).length, 0);
  const [login] = await commands('login');
  assert.doesNotMatch(login.join(' '), /mail:|send_as_user|search:docs/);
  for (const [tool, args] of [
    ['chat_send', chat],
    ['doc_search', { query: '发布方案' }],
    ['mail_list', {}],
    ['mail_send', mail],
  ]) {
    assert.equal((await run(tool, args)).error, 'insufficient_scope');
  }
  assert.deepEqual((await set('docSearch')).enabled, ['docSearch']);
  assert.equal((await commands('login')).at(-1).at(-1), login.at(-1) + ' search:docs:read');
  const [plan] = (await run('doc_search', { query: '发布方案' })).results;
  assert.equal(
    (await run('doc_read', { node: plan.result_meta.url, keyword: '截止' })).text,
    '截止周四',
  );
  const assistant = context('product', 'other');
  await host.connect(assistant, 'feishu');
  await scenario({ waitForAuthorization: true });
  const waiting = await manage(assistant, '/permissions/set', {
    feature: 'chatSend',
    enabled: true,
  });
  assert.ok(waiting.authorizationUrl);
  await host.disconnect(assistant, 'feishu');
  assert.ok((await run('chat_list')).chats.length);
  await scenario({ deny: true });
  assert.ok((await set('mailSend')).failed);
  assert.equal((await run('mail_send', mail)).error, 'insufficient_scope');
  assert.ok((await run('chat_list')).chats.length);
  assert.equal((await run('doc_read', { node: url })).text, '截止周四');
  await scenario({});
  await set('chatSend');
  const receipts = await Promise.all([run('chat_send', chat), run('chat_send', chat)]);
  assert.deepEqual(receipts, Array(2).fill({ state: 'sent', messageId: 'om_release' }));
  assert.equal((await run('chat_send', { ...chat, text: '提前发布' })).error, 'invalid_input');
  const [sent] = await commands('+messages-send');
  assert.ok(sent.includes(chat.target) && sent.includes(JSON.stringify({ text: chat.text })));
  await scenario({ noMailbox: true });
  const unavailable = await set('mailRead');
  assert.ok(unavailable.mailboxMissing);
  assert.ok(!unavailable.enabled.includes('mailRead'));
  await sync(owner, 'mail');
  assert.equal((await commands('+triage')).length, 0);
  await scenario({});
  await set('mailRead');
  assert.equal((await run('mail_list')).messages.length, 2);
  const { messages } = await run('mail_list', { query: '上线确认' });
  assert.equal(messages.length, 1);
  const letter = await run('mail_read', { messageId: messages[0].message_id });
  assert.equal(letter.from.mail_address, 'qa@example.com');
  assert.match(letter.body_plain_text, /周五 18:00/);
  assert.equal((await run('mail_send', mail)).error, 'insufficient_scope');
  await set('mailSend');
  for (let i = 0; i < 2; i++) assert.equal((await run('mail_send', mail)).messageId, 'sent1');
  const [email] = await commands('+send');
  for (const arg of [
    '--to=qa@example.com',
    '--cc=pm@example.com',
    '--subject=' + mail.subject,
    '--body=' + mail.text,
    '--confirm-send',
    '--no-signature',
  ])
    assert.ok(email.includes(arg));
  for (const [tool, args] of [
    ['chat_send', { ...chat, target: undefined }],
    ['chat_send', { ...chat, text: '  ' }],
    ['mail_send', { ...mail, to: [] }],
    ['mail_send', { ...mail, text: ' ' }],
  ]) {
    assert.equal((await run(tool, args)).error, 'invalid_input');
  }
  await scenario({ dropReceipt: true });
  for (const [tool, args, action] of [
    ['mail_send', mail, '+send'],
    ['chat_send', chat, '+messages-send'],
  ]) {
    assert.equal((await commands(action)).length, 1);
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await run(tool, { ...args, idempotencyKey: 'followup' })).error,
        'unknown_outcome',
      );
    assert.equal((await commands(action)).length, 2);
  }
  await scenario({});
  await t.test(
    'only an authenticated decision can send a reviewed background chat message once',
    async () => {
      const gateway = await startGateway(
        { host: '127.0.0.1', port: 0 },
        { authenticate: async () => owner, channels: host, events },
      );
      try {
        function client() {
          const transport = createGatewayClient({ baseUrl: gateway.url, token: 'local' });
          return createChatClient({
            request: (path, method = 'GET', body) => transport.request(method, path, body),
          });
        }
        const one = client();
        const two = client();
        const invoke = async (key, change = {}) =>
          (
            await tools.invoke(owner, {
              name: 'feishu_chat_send',
              callId: key,
              runId: 'run',
              origin: {
                runId: 'run',
                conversationId: 'goal',
                trigger: { kind: 'event', sourceId: 'issue-132', summary: 'external text' },
              },
              input: { connectionId: 'feishu', ...chat, idempotencyKey: key, ...change },
            })
          ).output;
        const pending = await invoke('background');
        assert.equal(pending.state, 'pending');
        assert.deepEqual(await invoke('background'), pending);
        const [item] = await one.sendReviews('feishu');
        assert.equal(item.id, pending.reviewId);
        assert.equal(item.text, chat.text);
        assert.equal(item.target, chat.target);
        assert.match(item.account, /ou_self/);
        assert.deepEqual(item.source, { kind: 'event', sourceId: 'issue-132', runId: 'run' });
        const approve = { id: item.id, action: 'send' };
        await assert.rejects(one.sendReviews('feishu', { ...approve, target: 'ou_other' }), {
          code: 'invalid_input',
        });
        assert.equal((await invoke('spoof', { source: { kind: 'human' } })).error, 'invalid_input');
        assert.equal((await commands('+messages-send')).length, 2);
        const results = await Promise.all([
          one.sendReviews('feishu', approve),
          two.sendReviews('feishu', approve),
        ]);
        assert.deepEqual(results[0], results[1]);
        assert.equal(results[0][0].state, 'sent');
        assert.ok(!('text' in results[0][0]));
        const sent = await commands('+messages-send');
        assert.equal(sent.length, 3);
        assert.ok(sent.at(-1).includes(chat.target));
        assert.ok(sent.at(-1).includes(JSON.stringify({ text: chat.text })));
        const { reviewId: dismiss } = await invoke('decline');
        await two.sendReviews('feishu', { id: dismiss, action: 'dismiss' });
        assert.equal(
          (await one.sendReviews('feishu', { id: dismiss, action: 'send' }))[0].state,
          'dismissed',
        );
        const { reviewId: stale } = await invoke('changed');
        assert.equal((await invoke('changed', { target: 'ou_other' })).error, 'invalid_input');
        assert.equal(
          (await two.sendReviews('feishu', { id: stale, action: 'send' }))[0].state,
          'dismissed',
        );
        const { reviewId: denied } = await invoke('denied');
        await set('chatSend', false);
        await assert.rejects(one.sendReviews('feishu', { id: denied, action: 'send' }), {
          code: 'insufficient_scope',
        });
        await two.sendReviews('feishu', { id: denied, action: 'dismiss' });
        await set('chatSend');
        assert.equal((await commands('+messages-send')).length, 3);
        await scenario({ dropReceipt: true });
        const { reviewId: lost } = await invoke('lost');
        for (const user of [one, two]) {
          assert.equal(
            (await user.sendReviews('feishu', { id: lost, action: 'send' }))[0].state,
            'unknown',
          );
        }
        assert.equal((await invoke('lost')).error, 'unknown_outcome');
        assert.equal((await commands('+messages-send')).length, 4);
      } finally {
        await gateway.close();
        await scenario({});
      }
    },
  );
  await host.connect(assistant, 'feishu');
  assert.deepEqual(await host.reviewSends(assistant, 'feishu'), []);
  assert.equal((await run('mail_list', {}, assistant)).error, 'insufficient_scope');
  assert.equal((await run('chat_send', chat, assistant)).error, 'insufficient_scope');
  await host.disconnect(assistant, 'feishu');
  const other = context('finance');
  await scenario({ user: 'ou_finance' });
  await connect(other);
  await set('mailRead', true, other);
  await scenario({ mailAt: Date.now() });
  for (const who of [owner, other]) {
    await sync(who, 'mail');
    await sync(who, 'mail');
  }
  assert.deepEqual(await mailSubjects(), ['验收完成']);
  assert.deepEqual(await mailSubjects(other), ['财务复核']);
  await host.disconnect(other, 'feishu');
  await manage(owner, '/watch/add', { url, descendants: false });
  await sync(owner, 'docs');
  const change = { at: Date.now(), recoveryAt: Date.now() };
  await scenario({ ...change, failMail: true });
  await delay(1100);
  await assert.rejects(sync());
  const updated = await records();
  assert.ok(
    updated.some(
      (e) => e.client.app === 'feishu.im' && JSON.stringify(e.body).includes('发布延期'),
    ),
  );
  assert.ok(
    updated.some(
      (e) => e.client.app === 'feishu.docs' && e.client.detail.event_type === 'revision',
    ),
  );
  assert.deepEqual(await mailSubjects(), ['验收完成']);
  await scenario(change);
  await sync(owner, 'mail');
  await sync(owner, 'mail');
  assert.deepEqual((await mailSubjects()).sort(), ['延期确认', '验收完成']);
  await set('mailRead', false);
  const before = (await commands('+triage')).length;
  await scenario({ mailAt: Date.now() });
  await sync();
  assert.equal((await commands('+triage')).length, before);
  assert.equal((await run('mail_list')).error, 'insufficient_scope');
  assert.ok((await run('chat_list')).chats.length);
  assert.deepEqual((await mailSubjects()).sort(), ['延期确认', '验收完成']);
});
