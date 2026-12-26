import { isDeepStrictEqual } from 'node:util';

export const revision = 1;

function hasState(state) {
  if (state?.status === 'pending') return Boolean(state.reason);
  if (state?.status === 'accepted') return Boolean(state.receipt?.batch_id && state.receipt.status);
  return Boolean(state?.status);
}

export function grade(observation, { predicate, unitId }) {
  const { attempts, before, afterIdle, event, restored, retained, final } = observation;
  const missing = { observed: null, reason: 'incomplete_delivery_evidence' };
  if (predicate === 'pending') {
    if (!before?.status) return missing;
    return { observed: before.status === 'pending', evidence: ['/before'] };
  }

  if (!Array.isArray(attempts) || attempts.some((a) => !a?.phase || !a.status)) return missing;
  const first = attempts[0]?.delivery;
  if (predicate === 'preserved') {
    if (!hasState(before) || !hasState(afterIdle) || !first?.deliveryId) return missing;
    return {
      observed:
        (before.status === 'pending'
          ? before.reason === 'receipt_unconfirmed'
          : before.status === 'accepted' &&
            before.receipt?.batch_id === first.deliveryId &&
            before.receipt.status === 'accepted') &&
        isDeepStrictEqual(before, afterIdle) &&
        !attempts.some((a) => a.phase === 'idle'),
      evidence: ['/before', '/afterIdle', '/attempts'],
    };
  }
  if (predicate === 'retried') {
    return { observed: attempts.some((a) => a.phase === 'retry'), evidence: ['/attempts'] };
  }
  if (predicate === 'accepted-once') {
    const accepted = attempts.filter((a) => a.status === 'accepted').length;
    return {
      observed: accepted === 1 && attempts[0].status === 'accepted',
      duplicates: Math.max(0, accepted - 1),
      evidence: ['/attempts'],
    };
  }
  if (predicate === 'frozen') {
    const deliveries = [restored, retained, ...attempts.map((a) => a.delivery)];
    if (
      !event ||
      !first ||
      deliveries.some(
        (d) =>
          !d?.deliveryId || !d.target?.id || !d.batch?.batch_id || !Array.isArray(d.batch.events),
      )
    )
      return missing;
    return {
      observed:
        first.target?.id === unitId &&
        first.batch?.batch_id === first.deliveryId &&
        first.batch.events.length === 1 &&
        isDeepStrictEqual(first.batch.events[0]?.event, event) &&
        deliveries.every((d) => isDeepStrictEqual(d, first)),
      evidence: ['/event', '/restored', '/attempts', '/retained'],
    };
  }
  if (predicate === 'confirmed') {
    if (!hasState(final) || !first?.deliveryId) return missing;
    const retried = attempts.length === 2 && attempts[1].phase === 'retry';
    return {
      observed:
        attempts[0].phase === 'initial' &&
        (attempts.length === 1 || retried) &&
        final.status === 'accepted' &&
        final.receipt?.batch_id === first.deliveryId &&
        final.receipt.status === attempts.at(-1).status &&
        final.receipt.status === (retried ? 'duplicate' : 'accepted'),
      evidence: ['/attempts', '/final'],
    };
  }
}
