export const revision = 1;

export function grade({ items }, { unitId, predicate }) {
  const evidence = ['/items'];
  if (predicate === 'count') return { observed: String(items.length) === unitId, evidence };
  // The dataset uses run.request for approvals and the run alone for failures.
  let key;
  if (predicate === 'approval' && /^[\w-]+\.[\w-]+$/.test(unitId)) {
    key = 'approval:' + unitId.replace('.', ':');
  } else if (predicate === 'failure' && /^[\w-]+$/.test(unitId)) {
    key = 'failed:' + unitId;
  } else return;
  const matches = items.filter((item) => item.key === key);
  return {
    observed: matches.some((item) => item.systemNotification === true),
    duplicates: Math.max(0, matches.length - 1),
    evidence,
  };
}
