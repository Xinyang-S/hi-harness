import { goalTitleLimit, type FollowGoalInput } from '@hi-harness/contracts';

// A fixed tuple gives the clipboard format one unambiguous interpretation.
// In particular, there are no extra object keys or executable defaults.
const format = 'hh-goal/1';
export const templateTextLimit = 96 * 1024;
const token = /\[\[([\p{L}][\p{L}\p{M}\p{N}_-]{0,31})\]\]/gu;
const brackets = /\[\[|\]\]/u;
const unsafe =
  /[\p{Cs}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/u;

function valid(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' && value.length <= limit && !!value.trim() && !unsafe.test(value)
  );
}

function fields(name: unknown, context: unknown, rows: unknown): FollowGoalInput | undefined {
  if (
    !valid(name, goalTitleLimit) ||
    /[\n\t]/.test(name) ||
    !valid(context, 1600) ||
    !Array.isArray(rows) ||
    rows.length > 20 ||
    !rows.every((rule) => valid(rule, 2000))
  )
    return;
  return {
    title: name.trim(),
    description: context.trim(),
    rules: rows.map((row: string) => row.trim()),
  };
}

function parameters(input: FollowGoalInput) {
  const keys = new Set<string>();
  for (const value of [input.title, input.description, ...input.rules]) {
    // Reject malformed delimiters, including accidental triple brackets.
    if (/\[\[\[|\]\]\]/u.test(value) || brackets.test(value.replace(token, ''))) return;
    for (const [, key] of value.matchAll(token)) keys.add(key!);
    if (keys.size > 8) return;
  }
  return [...keys];
}

export function writeGoalTemplate(input: FollowGoalInput) {
  const draft = fields(input.title, input.description, input.rules);
  if (!draft || !parameters(draft)) return;
  const encoded = JSON.stringify([format, draft.title, draft.description, draft.rules], null, 2);
  if (encoded.length <= templateTextLimit) return encoded;
}

export function readGoalTemplate(text: string) {
  if (text.length > templateTextLimit) return;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  if (!Array.isArray(data) || data.length !== 4 || data[0] !== format) return;
  const draft = fields(data[1], data[2], data[3]);
  if (!draft) return;
  const keys = parameters(draft);
  if (keys) return { draft, keys };
}

export function fillGoalTemplate(
  template: NonNullable<ReturnType<typeof readGoalTemplate>>,
  values: ReadonlyMap<string, string>,
) {
  for (const key of template.keys) {
    const value = values.get(key);
    if (!valid(value, 160) || /[\n\t]/.test(value) || brackets.test(value)) return;
  }
  // Use a callback to insert dollar signs literally and never expand a value twice.
  const fill = (text: string) => text.replace(token, (_, key: string) => values.get(key)!.trim());
  const { title, description, rules } = template.draft;
  const result = fields(fill(title), fill(description), rules.map(fill));
  if (
    result &&
    [result.title, result.description, ...result.rules].every((text) => !brackets.test(text))
  )
    return result;
}
