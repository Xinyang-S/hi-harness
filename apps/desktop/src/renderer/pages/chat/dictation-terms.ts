export type DictationTerm = { heard: string; written: string };
export type TermMatch = { start: number; end: number; term: DictationTerm };
export const maxTerms = 50;
export const termLength = 80;
const fold = (text: string) => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const word = (character: string | undefined) =>
  !!character && /[\p{Script=Latin}\p{M}0-9_]/u.test(character);

export function validTerm(heard: string, written: string) {
  return [heard, written].every(
    (text) =>
      text.length > 0 &&
      text.length <= termLength &&
      text === text.trim() &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\uFFFC]/u.test(text),
  );
}
export function termSnapshot(storage: Pick<Storage, 'getItem'>, key: string) {
  const saved = storage.getItem(key);
  const values: unknown = saved === null ? [] : JSON.parse(saved);
  if (!Array.isArray(values) || values.length > maxTerms) throw Error('invalid_dictation_terms');
  const terms: DictationTerm[] = [];
  const existing = new Set<string>();
  for (const item of values) {
    if (
      !item ||
      typeof item.heard !== 'string' ||
      typeof item.written !== 'string' ||
      !validTerm(item.heard, item.written) ||
      existing.has(fold(item.heard))
    )
      throw Error('invalid_dictation_terms');
    existing.add(fold(item.heard));
    terms.push({ heard: item.heard, written: item.written });
  }
  return { key, saved, terms };
}
export type TermSnapshot = ReturnType<typeof termSnapshot>;
export function saveTerms(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  snapshot: TermSnapshot,
  terms: DictationTerm[],
) {
  if (storage.getItem(snapshot.key) !== snapshot.saved) return false;
  if (
    terms.length > maxTerms ||
    terms.some(
      (term, i) =>
        !validTerm(term.heard, term.written) || duplicateTerm(terms.slice(0, i), term.heard),
    )
  )
    throw Error('invalid_dictation_terms');
  if (terms.length) storage.setItem(snapshot.key, JSON.stringify(terms));
  else storage.removeItem(snapshot.key);
  return true;
}
export function duplicateTerm(terms: DictationTerm[], heard: string) {
  return terms.some((item) => fold(item.heard) === fold(heard));
}

// Literal matches only. Fold ASCII without changing UTF-16 offsets and keep Latin words intact.
export function dictationMatches(text: string, terms: DictationTerm[]) {
  const input = fold(text);
  const byLength = terms
    .map((term) => ({ term, key: fold(term.heard) }))
    .filter((item) => item.key)
    .sort((a, b) => b.key.length - a.key.length);
  const matches: TermMatch[] = [];
  for (let start = 0; start < input.length; ) {
    const hit = byLength.find(
      ({ key }) =>
        input.startsWith(key, start) &&
        !(word(key[0]) && word(input[start - 1])) &&
        !(word(key.at(-1)) && word(input[start + key.length])),
    );
    if (!hit) {
      start++;
      continue;
    }
    const end = start + hit.key.length;
    if (text.slice(start, end) !== hit.term.written) {
      if (matches.length === 50) return { matches, limited: true };
      matches.push({ start, end, term: hit.term });
    }
    start = end;
  }
  return { matches, limited: false };
}
export function applyTermMatches(text: string, matches: TermMatch[], selected: Set<number>) {
  let result = '',
    offset = 0;
  for (const match of matches) {
    if (!selected.has(match.start)) continue;
    result += text.slice(offset, match.start) + match.term.written;
    offset = match.end;
  }
  return result + text.slice(offset);
}
export const appendDictation = (original: string, text: string) =>
  original + (original && text ? '\n' : '') + text;
