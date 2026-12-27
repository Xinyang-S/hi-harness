import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { readConfig, startRuntimeService } from '../../apps/runtime-service/dist/index.js';
import { createGatewayClient, createChatClient } from '../../packages/client-sdk/dist/index.js';
import { createComputerUseAccess } from '../../packages/policy/dist/index.js';
import { openSqliteStorage } from '../../plugins/storage/sqlite/dist/index.js';

const context = {
  scope: { tenantId: 'test', accountId: 'owner', agentId: 'default' },
  principalId: 'owner',
  requestId: 'access',
  traceId: 'access',
};
const app = { appId: 'test.notes', appName: 'Notes', server: 'cua_repl', profileId: 'codex' };

test('temporary grants survive restart, expire at the boundary, and stay out of permanent storage', async (t) => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'hh-app-grant-'));
  let storage = await openSqliteStorage({ dataRoot });
  t.after(async () => {
    await storage.close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  let grants = createComputerUseAccess(storage);
  const allowed = (owner = context, grant = app) =>
    grants.allowed(owner, grant.profileId, grant.server, grant.appId);
  await grants.rememberTemporarily(context, app);
  const [timed] = await grants.list(context);
  assert.equal(timed.remainingMs, 900000);
  assert.equal(timed.expiresAt, new Date(now + 900000).toISOString());
  assert.equal(
    await storage.transaction(
      context,
      async (tx) => !!(await tx.get('computer-use-app-grants', timed.id)),
    ),
    false,
  );
  const other = { ...context, principalId: 'someone' };
  assert.equal(await allowed(other), false);
  assert.deepEqual(await grants.list(other), []);
  await assert.rejects(grants.revoke(other, timed.id), { code: 'not_found' });
  for (const field of ['tenantId', 'accountId', 'agentId'])
    assert.equal(
      await allowed({ ...context, scope: { ...context.scope, [field]: 'elsewhere' } }),
      false,
    );
  for (const field of ['profileId', 'appId', 'server'])
    assert.equal(await allowed(context, { ...app, [field]: 'other' }), false);
  await storage.close();
  storage = await openSqliteStorage({ dataRoot });
  grants = createComputerUseAccess(storage);
  t.mock.timers.tick(899999);
  assert.equal(await allowed(), true);
  assert.equal((await grants.list(context))[0].remainingMs, 1);
  t.mock.timers.tick(1);
  assert.equal(await allowed(), false);
  assert.deepEqual(await grants.list(context), []);
  await grants.rememberTemporarily(context, app);
  await grants.revoke(context, timed.id);
  assert.equal(await allowed(), false);
  await grants.rememberTemporarily(context, app);
  await grants.remember(context, app);
  t.mock.timers.tick(900000);
  assert.equal(await allowed(), true);
  assert.deepEqual(
    (await grants.list(context)).map((item) => item.expiresAt),
    [undefined],
  );
  await grants.rememberTemporarily(context, app);
  t.mock.timers.tick(900000);
  assert.deepEqual(await grants.list(context), []);
  assert.equal(await allowed(), false);
});

test('desktop decisions bind to the active Codex request and skip only the next permitted requests', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hh-timed-approval-'));
  const token = randomUUID(),
    runtimeConfigPath = join(root, 'profiles.json'),
    command = join(root, 'codex.mjs');
  let service;
  t.after(async () => {
    await service?.stop();
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(
    command,
    `import {createInterface} from 'node:readline';
const send=frame=>console.log(JSON.stringify(frame))
import {writeFileSync} from 'node:fs'
const metadata=process.argv[2]
const threadId='b42f6d73-95b2-4010-8397-d1c5d11c9663'
let number=0,turnId,ephemeral=false
const notify=(method,data)=>send({method,params:{threadId,turnId,...data}})
function finish(text){
notify('item/completed',{item:{type:'agentMessage',id:'answer',text}})
notify('turn/completed',{turn:{id:turnId,status:'completed'}})
}
createInterface({input:process.stdin}).on('line',line=>{
const {id,method,params,result}=JSON.parse(line)
const reply=result=>send({id,result})
if(method==='initialize')reply({userAgent:'codex/0.171.0'})
else if(method==='config/read')reply({config:{}})
else if(method==='model/list')reply({data:[]})
else if(method==='thread/start'||method==='thread/resume'||method==='thread/read'){
if(method==='thread/start'){
ephemeral=!!params.ephemeral
if(!ephemeral)writeFileSync(metadata,JSON.stringify({type:'session_meta',payload:{id:threadId,dynamic_tools:params.dynamicTools}}))
}
reply({thread:{id:threadId,cwd:process.cwd(),path:metadata,status:{type:'idle'},turns:[]}})
}else if(method==='turn/start'){
turnId='turn-'+process.pid+'-'+(++number)
reply({turn:{id:turnId}})
notify('turn/started',{turn:{id:turnId}})
if(ephemeral)return finish('Notes title')
send({id:'permission',method:'mcpServer/elicitation/request',params:{threadId,turnId,mode:'form',serverName:'cua_repl',message:'Use Notes?',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',connector_id:'computer-use',persist:JSON.stringify(params.input).includes('One shot only')?[]:['always'],tool_params:{app:'test.notes'},tool_params_display:[{name:'app',value:'Notes'}]}}})
}else if(id==='permission')finish('Notes '+result.action)
else if(id!==undefined) reply({})
})
`,
  );
  await writeFile(
    runtimeConfigPath,
    JSON.stringify({
      profiles: [
        {
          kind: 'codex',
          profileId: 'codex',
          cwd: root,
          command: process.execPath,
          commandArgs: [command, join(root, 'fixture-tools.json')],
        },
      ],
    }),
  );
  service = await startRuntimeService(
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
  const gateway = createGatewayClient({ baseUrl: service.url, token });
  const client = createChatClient({
    request: (path, method = 'GET', body) => gateway.request(method, path, body),
  });
  const { conversationId: id } = await client.createHistoryDraft('codex', 'notes');
  async function waitFor(predicate) {
    let snapshot;
    for (let count = 0; count < 140; count++) {
      snapshot = await client.get(id);
      if (snapshot.status === 'failed') assert.fail(snapshot.failureReason ?? 'Turn failed');
      if (predicate(snapshot)) return snapshot;
      await sleep(70);
    }
    assert.fail('Timed out in ' + snapshot.status);
  }
  const approve = async () =>
    waitFor(
      (s) =>
        s.status === 'awaiting_approval' &&
        s.events.some(({ event }) => event.type === 'approval_required'),
    );
  await client.send(id, 'Use Notes', randomUUID());
  const first = await approve();
  const request = first.events.find(({ event }) => event.type === 'approval_required').event
    .request;
  assert.equal(request.details.timedAccess, true);
  const decision = 'allow-15-minutes';
  await assert.rejects(client.respondApproval(id, request.id, decision), { status: 400 });
  await assert.rejects(client.respondApproval(id, request.id, decision, randomUUID()), {
    status: 409,
  });
  assert.deepEqual(await client.computerUseApps(), []);
  await client.respondApproval(id, request.id, decision, first.runId);
  const answers = (count) =>
    waitFor((s) => s.messages.filter((m) => m.text === 'Notes accept').length === count);
  await answers(1);
  const [timed] = await client.computerUseApps();
  assert.equal(timed.appId, app.appId);
  assert.ok(timed.remainingMs > 0 && timed.remainingMs <= 900000);
  await client.send(id, 'Use Notes again', randomUUID());
  await answers(2);
  await client.revokeComputerUseApp(timed.id);
  await client.send(id, 'Use Notes after revocation', randomUUID());
  const last = await approve();
  assert.notEqual(last.runId, first.runId);
  await assert.rejects(client.respondApproval(id, request.id, decision, first.runId), {
    status: 409,
  });
  await client.respondApproval(id, request.id, 'deny', last.runId);
  await waitFor((s) => s.messages.some((m) => m.text === 'Notes decline'));
  await client.send(id, 'One shot only', randomUUID());
  const one = await approve();
  const once = one.events.find(({ event }) => event.type === 'approval_required').event.request;
  assert.equal(once.details.persistable, false);
  assert.equal(once.details.timedAccess, undefined);
  await assert.rejects(client.respondApproval(id, once.id, decision, one.runId), { status: 400 });
  await client.respondApproval(id, once.id, 'allow', one.runId);
  await answers(3);
  assert.deepEqual(await client.computerUseApps(), []);
});
