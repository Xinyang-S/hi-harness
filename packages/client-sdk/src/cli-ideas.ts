import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import {
  githubRepositorySchema,
  ideaDefinitionSchema,
  ideaPreparationSchema,
  ideaScheduleSchema,
  type IdeaLocale,
  type IdeaView,
} from '@hi-harness/contracts';
import type { createChatClient } from './chat.js';
import { GatewayClientError } from './client.js';

export const ideaUsage =
  'hh idea list [--group getting-started|projects|daily] [--locale en|zh-CN]\n' +
  '  hh idea preview <id> [--locale en|zh-CN] [--repository owner/repo] [--timezone ZONE] [--schedule TEXT]';

type Client = Pick<ReturnType<typeof createChatClient>, 'bundledIdeas' | 'previewIdea'>;
const option = { type: 'string', multiple: true } as const;
const unsafe =
  /[\p{Cs}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/u;

function parse(command: string | undefined, args: string[]) {
  if (command !== 'list' && command !== 'preview') return;
  const id = command === 'preview' ? args[0] : undefined;
  if (command === 'preview' && (!id || !/^[a-z][a-z0-9-]{0,63}$/.test(id))) return;
  const { values } = parseArgs({
    args: command === 'list' ? args : args.slice(1),
    options: {
      locale: option,
      group: option,
      repository: option,
      timezone: option,
      schedule: option,
    },
  });
  if (Object.values(values).some((items) => items.length !== 1)) return;
  const locale = values.locale?.[0] ?? 'en';
  if (locale !== 'en' && locale !== 'zh-CN') return;
  const group = values.group?.[0];
  if (group !== undefined && (id || !['getting-started', 'projects', 'daily'].includes(group)))
    return;
  const selection: Record<string, string> = {};
  const repository = values.repository?.[0];
  if (repository !== undefined) {
    if (!id) return;
    const parsed = githubRepositorySchema.safeParse(
      repository.startsWith('https://') ? repository : 'https://github.com/' + repository,
    );
    if (!parsed.success) return;
    const full = parsed.data.replace(/\/$/, '');
    const repo = full.split('/').at(-1);
    if (repo === '.' || repo === '..') return;
    selection.repository = full;
  }
  const timezone = values.timezone?.[0];
  if (timezone !== undefined) {
    if (!repository || !timezone || timezone.length > 100 || unsafe.test(timezone)) return;
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    selection.timezone = timezone;
  }
  const schedule = values.schedule?.[0];
  if (schedule !== undefined) {
    const parsed = ideaScheduleSchema.safeParse(schedule);
    if (!repository || !parsed.success || unsafe.test(schedule) || /[\n\t]/.test(schedule)) return;
    selection.schedule = parsed.data;
  }
  return { locale: locale as IdeaLocale, group, id, selection };
}

function options(command: string | undefined, args: string[]) {
  try {
    const result = parse(command, args);
    if (result) return result;
  } catch {
    // Parser and time zone errors can repeat arbitrary arguments.
  }
  throw new Error('Usage: ' + ideaUsage);
}

async function catalog(client: Client) {
  const { ideas } = await client.bundledIdeas();
  if (!Array.isArray(ideas)) throw new Error();
  const available: IdeaView[] = [];
  const seen = new Set<string>();
  for (const item of ideas) {
    if (item?.pluginId !== 'hh-ideas') continue;
    const { pluginId, activationId, ...metadata } = item;
    const idea = ideaDefinitionSchema.parse(metadata);
    if (
      typeof activationId !== 'string' ||
      !activationId ||
      unsafe.test(activationId) ||
      /\s/.test(activationId) ||
      activationId.length > 128 ||
      seen.has(idea.id)
    )
      throw new Error();
    seen.add(idea.id);
    if (
      !idea.placements.includes('ideas') ||
      idea.selector ||
      idea.action ||
      idea.group === 'suggested' ||
      (idea.form && idea.form !== 'github-pr-review')
    )
      continue;
    available.push({ ...idea, pluginId, activationId });
  }
  return available.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

function describe(idea: IdeaView, locale: IdeaLocale) {
  const translation = idea.translations?.[locale];
  function localized(text: string) {
    if (unsafe.test(text)) throw new Error();
    return text.replaceAll('{agent}', locale === 'en' ? 'your assistant' : '你的助手');
  }
  return {
    id: idea.id,
    group: idea.group,
    title: localized(translation?.title?.trim() || idea.copy.title),
    description: localized(translation?.description?.trim() || idea.copy.description),
    ...(idea.form === 'github-pr-review' && {
      required: ['repository'],
      optional: ['timezone', 'schedule'],
    }),
  };
}

export async function ideaCommand(
  command: string | undefined,
  args: string[],
  getClient: () => Client,
) {
  const { locale, id, group, selection } = options(command, args);
  const client = getClient();
  const unavailable = new Error('Idea unavailable. Run hh idea list for available IDs.');
  const wrongFields = new Error(
    'Check the fields shown by hh idea list. Only a repository idea accepts --repository, --timezone or --schedule.',
  );
  try {
    const ideas = await catalog(client);
    if (!id)
      return {
        locale,
        ideas: ideas
          .filter((idea) => !group || idea.group === group)
          .map((idea) => describe(idea, locale)),
      };
    const idea = ideas.find((item) => item.id === id);
    if (!idea) throw unavailable;
    if ((idea.form === 'github-pr-review') !== !!selection.repository) throw wrongFields;
    const summary = describe(idea, locale);
    const result = ideaPreparationSchema.parse(
      await client.previewIdea(idea, randomUUID(), selection, locale),
    );
    if (!('draft' in result) || unsafe.test(result.draft)) throw new Error();
    return { ...summary, locale, draft: result.draft };
  } catch (error) {
    if (error === unavailable || error === wrongFields) throw error;
    if (error instanceof GatewayClientError) {
      if (error.status === 401 || error.status === 403)
        throw new Error('Access denied. Check the account and selected assistant.');
      if (error.status === 404 || error.status === 409)
        throw new Error(
          'Idea or catalog unavailable. Check the Runtime version and list the ideas again.',
        );
    }
    throw new Error('Could not read the idea catalog or prepare the draft.');
  }
}
