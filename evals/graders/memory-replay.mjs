import { isDeepStrictEqual } from 'node:util';

export const revision = 2;

export function grade(
  observation,
  { stage, unitId, predicate },
  { memoryId, initialOperationId, versions },
) {
  const snapshot = observation[stage];
  const missing = { observed: null, reason: 'incomplete_memory_evidence' };
  if (!snapshot) return missing;
  const path = '/' + stage;
  const target = unitId === 'peer' ? 'peer' : 'primary';
  const { revision, content } = versions[unitId];
  const deleted = unitId === 'deleted';

  if (predicate === 'receipt') {
    const first = observation['memory-initial']?.receipt;
    if (!first?.operationId || !snapshot.receipt?.operationId) return missing;
    return {
      observed:
        first.status === 'accepted' &&
        first.memoryId === memoryId &&
        first.operationId === initialOperationId &&
        first.revision === revision &&
        isDeepStrictEqual(snapshot.receipt, first),
      evidence: ['/memory-initial/receipt', path + '/receipt'],
    };
  }

  if (predicate === 'document') {
    const saved = snapshot[target]?.document;
    if (saved === undefined) return missing;
    return {
      observed:
        saved?.memoryId === memoryId &&
        saved.revision === revision &&
        saved.status === (deleted ? 'deleted' : 'active') &&
        saved.content === content,
      evidence: [path + '/' + target + '/document'],
    };
  }

  const old = predicate === 'old-hit' || predicate === 'original-indexed';
  const result = old ? snapshot.original : snapshot[target]?.recall;
  if (result?.state !== 'used' || result.partial !== false || !Array.isArray(result.items))
    return missing;
  if (predicate === 'old-hit')
    return { observed: result.items.length > 0, evidence: [path + '/original'] };
  if (predicate === 'exact-recall' || predicate === 'original-indexed') {
    return {
      observed: isDeepStrictEqual(result.items, deleted ? [] : [{ memoryId, revision, content }]),
      evidence: [old ? path + '/original' : path + '/' + target + '/recall'],
    };
  }
}
