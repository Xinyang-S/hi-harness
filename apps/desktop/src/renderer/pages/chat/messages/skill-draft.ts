export type SkillDraft = { name: string; description: string; body: string };

export function prepareSkillDocument({ name, description, body }: SkillDraft) {
  const id = name.trim();
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id))
    return { error: 'name' } as const;
  // One indented line keeps punctuation and YAML-like input inside the description.
  const summary = description.trim().replace(/\s+/g, ' ');
  if (!summary || /[\u0000-\u001f\u007f]/.test(summary)) return { error: 'description' } as const;
  if (summary.length > 1024) return { error: 'size' } as const;
  if (!body.trim() || body.includes('\0')) return { error: 'body' } as const;
  const text = ['---', 'name: ' + id, 'description: >-', '  ' + summary, '---', '', body].join(
    '\n',
  );
  if (new TextEncoder().encode(JSON.stringify({ text })).byteLength > 128 * 1024)
    return { error: 'size' } as const;
  return { name: id, text } as const;
}
