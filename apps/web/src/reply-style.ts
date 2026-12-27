import {
  replyTraits,
  replyVoices,
  ReplyStyleChangeSchema,
  ReplyStyleSchema,
  type ReplyStyle,
  type ReplyStyleBatch,
} from '@hi-harness/contracts/reply-style';

export const fields = ['voice', ...replyTraits] as const;
export type Field = (typeof fields)[number];
export type Value = NonNullable<ReplyStyle[Field]>;
export type Preview = { saved: ReplyStyle; draft: ReplyStyle };
export const options = (key: Field): readonly Value[] => {
  if (key === 'voice') return replyVoices;
  if (key === 'visual') return ['default', 'minimal'];
  if (key === 'emoji') return ['default', 'less', 'more', 'every_sentence'];
  return ['default', 'less', 'more'];
};
export function editStyle(style: ReplyStyle, key: Field, raw: string): ReplyStyle {
  const change = ReplyStyleChangeSchema.parse({
    key,
    value: key !== 'voice' && raw === 'default' ? null : raw,
  });
  const next = { ...style };
  if (change.value === null || change.value === 'default') delete next[key];
  else Object.assign(next, { [key]: change.value });
  return next;
}
export const valueOf = (style: ReplyStyle, field: Field): Value => style[field] ?? 'default';

export function changes({ saved, draft }: Preview): ReplyStyleBatch['changes'] {
  return fields
    .filter((key) => valueOf(saved, key) !== valueOf(draft, key))
    .map((key) =>
      ReplyStyleChangeSchema.parse({
        key,
        value: draft[key] ?? (key === 'voice' ? 'default' : null),
      }),
    );
}

// Reconcile the original edits against a fresh read. An uncertain write is never replayed here.
export function reconcile(preview: Preview, latest: unknown) {
  const saved = ReplyStyleSchema.parse(latest);
  let draft = saved,
    conflict = false;
  for (const { key } of changes(preview)) {
    const desired = valueOf(preview.draft, key);
    if (valueOf(saved, key) === desired) continue;
    if (valueOf(saved, key) !== valueOf(preview.saved, key)) conflict = true;
    draft = editStyle(draft, key, desired);
  }
  return {
    saved,
    draft,
    status: conflict
      ? ('conflict' as const)
      : draft === saved
        ? ('saved' as const)
        : ('pending' as const),
  };
}
