import { document } from './memory.mjs';

export async function execute(handle, input, { capture, trace }) {
  const { id, content, peerContent, query, originalQuery } = handle.fixture;
  const first = document({ id, content });
  const { service, context } = handle.initial;
  const peer = { ...context, scope: { ...context.scope, agentId: 'peer' } };
  const observation = { completeByStage: {} };

  async function snapshot(store, stage, receipt = undefined) {
    if (receipt) {
      const { memoryId, operationId, revision, status } = receipt;
      trace('memory.written', { stage, memoryId, operationId, revision, status });
    }
    async function search(actor, text, source) {
      const result = await store.recall(actor, { query: text, mode: 'keyword', rerank: false });
      const { requestId, partial, channels, items } = result;
      const state = channels.keyword.state;
      trace('memory.recalled', { stage, source, requestId, partial, state, count: items.length });
      return {
        requestId,
        partial,
        state,
        items: items.map(({ memoryId, revision, content }) => ({ memoryId, revision, content })),
      };
    }
    async function read(actor) {
      const source = actor.scope.agentId;
      const document = await store.get(actor, id);
      trace('memory.read', {
        stage,
        source,
        memoryId: id,
        revision: document?.revision,
        status: document?.status,
      });
      return { document, recall: await search(actor, query, source) };
    }
    observation[stage] = {
      receipt,
      primary: await read(context),
      peer: await read(peer),
      original: await search(context, originalQuery, 'original'),
    };
    observation.completeByStage[stage] = true;
    capture(observation);
  }

  // Use identical document and operation IDs under the same account and principal.
  const created = await service.upsert(context, first);
  await service.upsert(peer, document({ id, content: peerContent }));
  await snapshot(service, 'memory-initial', created);

  const change = { memoryId: id, operationId: 'change-' + id, expectedRevision: created.revision };
  const changed =
    input.action === 'delete'
      ? await service.remove(context, change)
      : await service.upsert(context, { ...first, ...change, content: input.content });
  await snapshot(service, 'memory-changed', changed);

  const reopened = await handle.reopen();
  await snapshot(reopened.service, 'memory-reopened');
  // Retry the original operation with a fresh request ID.
  const retry = { ...context, requestId: context.requestId + '-retry' };
  const replay = await reopened.service.upsert(retry, first);
  await snapshot(reopened.service, 'memory-replay', replay);
  return {
    observation: { ...observation, complete: true },
    usage: { operations: [], complete: true },
  };
}
