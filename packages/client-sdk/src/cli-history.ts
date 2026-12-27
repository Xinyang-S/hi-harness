import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import type { DataScope, RuntimeHistorySession, RuntimeKind } from '@hi-harness/contracts';
import { createChatClient } from './chat.js';
import { createGatewayClient, GatewayClientError, type GatewayClientOptions } from './client.js';

export const historyUsage = `hh history sources
  hh history list --profile ID [--profile ID]... [--query TEXT] [--project NAME] [--cursor CURSOR] [--show-paths]
  hh history open --profile ID --selection ID [--query TEXT] [--cursor CURSOR]`;

const textOption = { type: 'string' } as const;
type Source = { profileId: string; kind: RuntimeKind };

function nonblank(value: string | undefined, max: number, option: string) {
  if (!value?.trim() || value.length > max || value !== value.trim())
    throw new Error('Invalid ' + option);
  return value;
}

function scopeKey(origin: string, scope?: DataScope) {
  if (!scope?.tenantId || !scope.accountId || !scope.agentId)
    throw new Error('Cannot verify the selected account and Agent');
  return JSON.stringify([origin, scope.tenantId, scope.accountId, scope.agentId]);
}

// A comparison key for the reviewed summary, never a permission or a stored binding.
function selection(
  scope: string,
  source: Source,
  item: RuntimeHistorySession,
  transcript: boolean,
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        scope,
        source.profileId,
        source.kind,
        transcript,
        item.nativeSessionId,
        item.nativeSessionVersion,
        item.title,
        item.cwd,
        item.updatedAt,
      ]),
    )
    .digest('hex')
    .slice(0, 32);
}

function projectName(cwd?: string) {
  return cwd
    ?.split(/[/\\]+/)
    .filter(Boolean)
    .at(-1);
}

function summarize(item: RuntimeHistorySession, showPaths: boolean) {
  const project = projectName(item.cwd);
  const title = (
    !showPaths && item.cwd ? item.title.replaceAll(item.cwd, () => project ?? '…') : item.title
  ).slice(0, 200);
  return { title, project, ...(showPaths && { cwd: item.cwd }), updatedAt: item.updatedAt };
}

function validItem(item: RuntimeHistorySession) {
  return (
    typeof item.nativeSessionId === 'string' &&
    !!item.nativeSessionId.trim() &&
    typeof item.nativeSessionVersion === 'string' &&
    !!item.nativeSessionVersion.trim() &&
    item.nativeSessionVersion.length <= 512 &&
    typeof item.title === 'string' &&
    (item.cwd === undefined ||
      (typeof item.cwd === 'string' && !!item.cwd.trim() && item.cwd.length <= 4096)) &&
    (item.updatedAt === undefined || Number.isFinite(item.updatedAt))
  );
}

function parseHistoryArgs(command: string | undefined, args: string[]) {
  if (command !== 'sources' && command !== 'list' && command !== 'open')
    throw new Error('Usage: ' + historyUsage);
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      profile: { ...textOption, multiple: true },
      selection: textOption,
      query: textOption,
      cursor: textOption,
      project: textOption,
      'show-paths': { type: 'boolean' },
    },
  });
  const used = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    const key = token.name;
    if (
      command === 'sources' ||
      (command === 'list' && key === 'selection') ||
      (command === 'open' && (key === 'project' || key === 'show-paths')) ||
      (key !== 'profile' && used.has(key))
    )
      throw new Error('Unexpected or repeated --' + key);
    used.add(key);
  }
  const profiles = (values.profile ?? []).map((id) => nonblank(id, 200, '--profile'));
  if (
    command !== 'sources' &&
    (!profiles.length || profiles.length > 8 || new Set(profiles).size !== profiles.length)
  )
    throw new Error('Choose one to eight distinct --profile IDs');
  if ((command === 'open' || values.cursor !== undefined) && profiles.length !== 1)
    throw new Error('Choose exactly one --profile when opening or paging');
  if (command === 'open' && !/^[0-9a-f]{32}$/.test(values.selection ?? ''))
    throw new Error('Use a --selection ID from hh history list');
  const filters = {
    ...(values.query !== undefined && { query: nonblank(values.query, 200, '--query') }),
    ...(values.cursor !== undefined && { cursor: nonblank(values.cursor, 512, '--cursor') }),
    limit: 100,
  };
  const project =
    values.project === undefined
      ? undefined
      : nonblank(values.project, 200, '--project').toLowerCase();
  return { command, values, profiles, filters, project };
}

export async function historyCommand(
  action: string | undefined,
  args: string[],
  connect: () => GatewayClientOptions,
) {
  const { command, values, profiles, filters, project } = parseHistoryArgs(action, args);
  const options = connect();
  const origin = new URL(options.baseUrl).origin;
  const { scope } = await createGatewayClient(options).status();
  const identity = scopeKey(origin, scope);
  if (!scope || (options.agentId && options.agentId !== scope.agentId))
    throw new Error('The selected Agent changed');
  const gateway = createGatewayClient({ ...options, agentId: scope.agentId });
  const chat = createChatClient({
    request: (path, method = 'GET', body) => gateway.request(method, path, body),
  });
  const available = (await chat.historySources()).map(({ profileId, kind }) => ({
    profileId,
    kind,
  }));
  if (command === 'sources') return { status: 'candidates', sources: available };
  const sources = profiles.map((profileId) => {
    const match = available.filter((source) => source.profileId === profileId);
    if (match.length !== 1)
      throw new Error('Unknown or ambiguous profile. Check hh history sources');
    return match[0]!;
  });
  async function read(source: Source) {
    const page = await chat.historySessions(source.profileId, filters);
    if (
      !Array.isArray(page.items) ||
      page.items.length > filters.limit ||
      !page.items.every(validItem) ||
      new Set(page.items.map((item) => item.nativeSessionId)).size !== page.items.length ||
      typeof page.supportsTranscript !== 'boolean' ||
      (page.nextCursor !== undefined &&
        (typeof page.nextCursor !== 'string' ||
          !page.nextCursor.trim() ||
          page.nextCursor.trim() !== page.nextCursor ||
          page.nextCursor.length > 512 ||
          page.nextCursor === values.cursor))
    )
      throw new Error('Invalid native history page');
    return page;
  }
  async function checkScope() {
    if (scopeKey(origin, (await gateway.status()).scope) !== identity)
      throw new Error('The selected account or Agent changed. List history again');
  }
  if (command === 'list') {
    const pages = await Promise.all(
      sources.map(async (source) => {
        try {
          const page = await read(source);
          return {
            ...source,
            status: 'listed',
            supportsTranscript: page.supportsTranscript,
            nextCursor: page.nextCursor,
            items: page.items
              .filter((item) => !project || projectName(item.cwd)?.toLowerCase().includes(project))
              .map((item) => ({
                ...summarize(item, values['show-paths'] === true),
                selection: selection(identity, source, item, page.supportsTranscript),
              })),
          };
        } catch (error) {
          return {
            ...source,
            status:
              error instanceof GatewayClientError && error.code === 'invalid_request'
                ? 'unsupported'
                : 'unavailable',
          };
        }
      }),
    );
    await checkScope();
    return {
      status: pages.every((page) => page.status === 'listed') ? 'listed' : 'incomplete',
      pages,
    };
  }
  const source = sources[0]!;
  const page = await read(source);
  const chosen = page.items.find(
    (item) => selection(identity, source, item, page.supportsTranscript) === values.selection,
  );
  if (!chosen)
    throw new Error(
      'Selection missing or changed. List history again with the same profile, query and cursor',
    );
  await checkScope();
  try {
    const saved = await chat.resumeHistorySession(source.profileId, {
      nativeSessionId: chosen.nativeSessionId,
      nativeSessionVersion: chosen.nativeSessionVersion,
      title: chosen.title.trim().slice(0, 120) || chosen.nativeSessionId.slice(0, 120),
      ...(chosen.cwd && { cwd: chosen.cwd }),
    });
    await checkScope();
    if (
      saved.purpose === 'history' &&
      saved.profileId === source.profileId &&
      saved.nativeSessionId === chosen.nativeSessionId &&
      typeof saved.conversationId === 'string' &&
      !!saved.conversationId.trim()
    ) {
      return {
        status: 'opened',
        ...source,
        conversationId: saved.conversationId,
        summaryOnly: saved.historySummaryOnly === true,
      };
    }
  } catch {
    // A rejected or interrupted response may follow a successful binding. Do not retry.
  }
  return { status: 'open_unconfirmed', ...source };
}
