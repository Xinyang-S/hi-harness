import type { SkillSummary } from '@hi-harness/client-sdk';
import { skillDescription } from '../../skills/skill-description.js';
import { t } from '../../../i18n/locale.js';

export function availableSkills(items: readonly SkillSummary[]) {
  // Only insert visible identifiers. Synced catalogs can include names outside
  // the personal skill format. Reference markers must never become draft text.
  return items.filter(
    (item) =>
      item.enabled &&
      !item.overridden &&
      item.name.trim() &&
      !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFFFC]/u.test(item.name),
  );
}

export function filterSkills(items: readonly SkillSummary[], query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  if (!terms[0]) return items;
  return items.filter((item) => {
    const text = [item.name, item.displayName, item.description, skillDescription(item)]
      .join(' ')
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function selectionIsCurrent(
  selection: readonly SkillSummary[],
  available: readonly SkillSummary[],
) {
  const current = new Map(available.map((item) => [item.name, item]));
  return (
    selection.length > 0 &&
    selection.every((item) => {
      const match = current.get(item.name);
      return (
        match?.source === item.source &&
        match.description === item.description &&
        match.displayName === item.displayName
      );
    })
  );
}

export function skillRequest(selection: readonly SkillSummary[]) {
  // Skill instructions, descriptions and display names never enter the draft.
  return selection
    .map(({ name }) => t('desktop.skillPicker.instruction', { name: JSON.stringify(name) }))
    .join(' ');
}

export function insertSkillRequest(draft: string, start: number, end: number, request: string) {
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const text = (/\S$/.test(before) ? ' ' : '') + request + (/^\s/.test(after) ? '' : ' ');
  return { draft: before + text + after, caret: before.length + text.length };
}
