import { parseArgs } from 'node:util';
import type { createChatClient, SkillSummary } from './chat.js';
import { GatewayClientError } from './client.js';
import { compareSkillText } from './skill-comparison.js';

type SkillReader = Pick<ReturnType<typeof createChatClient>, 'skills' | 'skill'>;
const option = { type: 'string' } as const;
const options = {
  list: ['source', 'state', 'query', 'duplicates'],
  show: ['source'],
  compare: ['from', 'to'],
};

function parse(command: keyof typeof options, args: string[]) {
  try {
    const parsed = parseArgs({
      args,
      options: {
        source: option,
        state: option,
        query: option,
        duplicates: { type: 'boolean' },
        from: option,
        to: option,
      },
      allowPositionals: true,
      tokens: true,
    });
    const seen = new Set<string>();
    for (const token of parsed.tokens) {
      if (token.kind !== 'option') continue;
      if (
        !options[command].includes(token.name) ||
        seen.has(token.name) ||
        token.value?.trim() === ''
      )
        throw new Error();
      seen.add(token.name);
    }
    return parsed;
  } catch {
    throw new Error('Invalid skill options. Run hh --help for usage.');
  }
}

function state(item: SkillSummary) {
  return item.overridden ? 'overridden' : item.enabled ? 'enabled' : 'disabled';
}

function variant(items: SkillSummary[], name: string, source?: string) {
  const matches = items.filter((item) => item.name === name && (!source || source === item.source));
  if (!matches.length) throw new Error('Skill or source not found. Check hh skill list.');
  if (matches.length !== 1) throw new Error('Multiple copies found. Select one with --source.');
  return matches[0]!;
}

async function request<T>(call: () => Promise<T>) {
  try {
    return await call();
  } catch (error) {
    if (error instanceof GatewayClientError)
      throw new Error('Skill request failed (HTTP ' + error.status + ').');
    throw new Error('Skill request failed.');
  }
}

async function read(client: SkillReader, selected: SkillSummary) {
  // Always qualify the name. An unqualified read can fall back to unmanaged skills.
  const result = await request(() => client.skill(selected.name, selected.source));
  if (result?.name !== selected.name || typeof result.text !== 'string')
    throw new Error('Unexpected skill document.');
  return result.text;
}

async function review(command: keyof typeof options, args: string[], connect: () => SkillReader) {
  const { positionals, values } = parse(command, args);
  const [name = ''] = positionals;
  if (command === 'list') {
    if (positionals.length) throw new Error('hh skill list takes no positional arguments.');
    if (values.state && !['enabled', 'disabled', 'overridden'].includes(values.state))
      throw new Error('--state must be enabled, disabled or overridden.');
  } else if (
    positionals.length !== 1 ||
    !name.trim() ||
    name.startsWith('.') ||
    /[\\/\p{Cc}]/u.test(name)
  ) {
    throw new Error('Use one skill name from hh skill list.');
  }
  if (command === 'compare' && (!values.from || !values.to || values.from === values.to))
    throw new Error('Select two different sources with --from and --to.');

  const client = connect();
  const result = await request(() => client.skills());
  if (
    !Array.isArray(result?.items) ||
    result.items.some(
      (item) =>
        !item ||
        typeof item.name !== 'string' ||
        typeof item.description !== 'string' ||
        typeof item.source !== 'string' ||
        !item.source.trim() ||
        typeof item.enabled !== 'boolean' ||
        (item.displayName !== undefined && typeof item.displayName !== 'string') ||
        (item.overridden !== undefined && typeof item.overridden !== 'boolean'),
    )
  )
    throw new Error('Unexpected skill catalog.');
  const { items } = result;
  if (command === 'list') {
    // Count before filtering so a hidden higher-priority copy is still explained.
    const copies = new Map<string, number>();
    const preferred = new Map<string, string>();
    for (const item of items) {
      copies.set(item.name, (copies.get(item.name) ?? 0) + 1);
      if (!item.overridden) preferred.set(item.name, item.source);
    }
    const query = values.query?.toLowerCase();
    return {
      items: items
        .filter(
          (item) =>
            (!values.source || values.source === item.source) &&
            (!values.state || values.state === state(item)) &&
            (!values.duplicates || copies.get(item.name)! > 1) &&
            (!query ||
              [item.name, item.displayName, item.description].some((text) =>
                text?.toLowerCase().includes(query),
              )),
        )
        .map((item) => ({
          name: item.name,
          displayName: item.displayName,
          source: item.source,
          state: state(item),
          description: item.description,
          copies: copies.get(item.name),
          preferredSource: preferred.get(item.name),
        })),
    };
  }
  if (command === 'show') {
    const selected = variant(items, name, values.source);
    return {
      name,
      source: selected.source,
      state: state(selected),
      text: await read(client, selected),
    };
  }
  const from = variant(items, name, values.from);
  const to = variant(items, name, values.to);
  const before = await read(client, from);
  const after = await read(client, to);
  return {
    name,
    from: { source: from.source, state: state(from) },
    to: { source: to.source, state: state(to) },
    ...compareSkillText(before, after),
  };
}

export async function skillCommand(
  command: string | undefined,
  args: string[],
  connect: () => SkillReader,
) {
  if (command !== 'list' && command !== 'show' && command !== 'compare')
    throw new Error('Unknown skill command. Run hh --help for usage.');
  // JSON already escapes C0 characters. Escape terminal controls and
  // direction overrides as well while preserving the parsed document.
  return JSON.stringify(await review(command, args, connect)).replace(
    /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu,
    (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}
