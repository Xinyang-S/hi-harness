import { createEventDecisionService, createEventService } from '@hi-harness/events';

export async function execute({ initial, reopen }, { event, loseAck }, { capture, trace }) {
  // The local receiver outlives the Events service. Only the first reply can be lost.
  const accepted = new Set();
  const attempts = [];
  let phase = 'initial';
  function start({ storage, snapshot, mergeWindowMs }) {
    return createEventService({
      storage,
      snapshot: async () => snapshot,
      mergeWindowMs: async () => mergeWindowMs,
      decision: createEventDecisionService({
        evaluate: async ({ questions }) =>
          Object.fromEntries(questions.map(({ id }) => [id, 'do'])),
      }),
      receiver: {
        async accept(_, delivery) {
          const { deliveryId } = delivery;
          const status = accepted.has(deliveryId) ? 'duplicate' : 'accepted';
          accepted.add(deliveryId);
          attempts.push({ phase, status, delivery: structuredClone(delivery) });
          trace('receiver.receipt', { phase, deliveryId, status, target: delivery.target.id });
          if (loseAck && attempts.length === 1) {
            trace('receiver.ack-lost', { deliveryId });
            throw Error('Simulated lost acknowledgement');
          }
          return { batch_id: deliveryId, status };
        },
      },
    });
  }

  const { context } = initial;
  const service = start(initial);
  const { eventId } = await service.ingest(context, event);
  await service.processPending(context);
  await service.processDeliveries(context);
  const before = (await service.get(context, eventId))?.delivery;
  const deliveryId = attempts[0]?.delivery.deliveryId;
  trace('delivery.before-restart', { eventId, deliveryId, status: before?.status });
  capture({ complete: false, before, attempts: [...attempts] });

  phase = 'idle';
  const restarted = start(await reopen());
  const restored = deliveryId && (await restarted.getDelivery(context, deliveryId));
  await restarted.processPending(context);
  await restarted.processDeliveries(context);
  const afterIdle = (await restarted.get(context, eventId))?.delivery;
  trace('delivery.after-idle', { eventId, deliveryId, status: afterIdle?.status });
  const checkpoint = { before, afterIdle, restored, completeByStage: { 'event-restart': true } };
  capture({ ...checkpoint, complete: false, attempts: [...attempts] });

  phase = 'retry';
  trace('delivery.retry', { eventId, deliveryId });
  await restarted.deliver(context, eventId);
  // A further explicit call and an idle tick must both leave the receipt alone.
  phase = 'settled';
  await restarted.deliver(context, eventId);
  await restarted.processDeliveries(context);
  const final = (await restarted.get(context, eventId))?.delivery;
  const retained = deliveryId && (await restarted.getDelivery(context, deliveryId));
  trace('delivery.final', { eventId, deliveryId, status: final?.status, count: attempts.length });
  return {
    observation: { ...checkpoint, complete: true, event, attempts, retained, final },
    usage: { operations: [], complete: true },
  };
}
