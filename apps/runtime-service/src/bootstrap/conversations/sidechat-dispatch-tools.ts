import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ApplicationError,
  isRuntimeKind,
  runtimeKinds,
  type RequestContext,
  type RuntimePermission,
  type SidechatHandoff,
  type SidechatSummary,
  type ToolDefinition,
  type ToolService,
} from '@hi-harness/contracts';
import {
  sidechatResultRef,
  type ChatService,
  type ConversationService,
  type DispatchProfile,
} from '@hi-harness/conversations';

export interface SidechatDispatchDeps {
  historySources: ChatService['historySources'];
  createDraft: ChatService['createHistoryDraft'];
  rename(context: RequestContext, conversationId: string, name: string): Promise<void>;
  mainConversation: ChatService['mainConversation'];
  getSnapshot?: ConversationService['dispatchedSidechatResult'];
  notifyMainOnComplete?(
    context: RequestContext,
    input: {
      sidechatId: string;
      turnId: string;
      title: string;
      harness: string;
      status: string;
      replyText: string;
    },
  ): Promise<void>;
  /** Optional poll interval override for tests; defaults to adaptive 2s → 5s → 15s backoff. */
  pollIntervalMs?: number;
  append(
    context: RequestContext,
    input: {
      conversationId: string;
      clientMessageId: string;
      text: string;
      dispatchProfile?: DispatchProfile;
    },
    permission: RuntimePermission | null,
  ): Promise<unknown>;
  sidechats(
    context: RequestContext,
    page: { limit: number },
  ): Promise<{
    sessions: readonly SidechatSummary[];
  }>;
}

const TERMINAL_WORKER_STATUSES = new Set([
  'idle',
  'completed',
  'succeeded',
  'failed',
  'cancelled',
  'error',
]);

/** Carry a finished worker's result to Main Chat, tied to the turn that produced it. */
export function createSidechatResultDelivery(deps: {
  conversations(): Pick<
    ConversationService,
    'deliver' | 'main' | 'sidechatHandoff' | 'dispatchedSidechatResult'
  >;
}): Required<Pick<SidechatDispatchDeps, 'append' | 'getSnapshot' | 'notifyMainOnComplete'>> {
  return {
    append: (context, input, permission) =>
      deps
        .conversations()
        .deliver(
          context,
          { ...input, wake: 'now', steer: false, sidechatDispatch: true },
          permission,
        ),
    getSnapshot: (context, conversationId) =>
      deps.conversations().dispatchedSidechatResult(context, conversationId),
    async notifyMainOnComplete(context, done) {
      const conversations = deps.conversations();
      const { sidechatId, title, harness, status, replyText, turnId } = done;
      // The receipt commits with the message, so a retry after a lost response stops here.
      const saved = await conversations.sidechatHandoff(context, sidechatId);
      if (saved && saved.status !== 'pending' && saved.turnId === turnId) return;
      const ref = sidechatResultRef(turnId);
      const summary = replyText
        ? `旁聊「${title}」（${harness}，ID: ${sidechatId}）已执行完成（状态：${status}）。请基于以下结果直接向用户清晰汇报（包含「${title}」以便展示下钻索引，如有图片或文件路径请一并附给用户）：\n\n${replyText}`
        : `旁聊「${title}」（${harness}，ID: ${sidechatId}）已结束（状态：${status}），请简要向用户同步结果并附上「${title}」以便下钻查看。`;
      const main = await conversations.main(context);
      await conversations.deliver(context, {
        conversationId: main.conversationId,
        clientMessageId: ref,
        text: `${summary}\n\n用 request_output 汇报这项结果时，在 evidenceRefs 中填写 "${ref}"。顺带提及或仍在等待时不要填写。`,
        displayText: '',
        wake: 'now',
        sidechatResult: { conversationId: sidechatId, turnId },
      });
    },
  };
}

/** Tell a dispatched sidechat what is recorded about its result, without Main Chat content. */
export function sidechatHandoffReminder(handoff: SidechatHandoff) {
  const status =
    handoff.status === 'pending'
      ? 'No result from this side chat is recorded in the main chat. If asked whether it was reported back, say you cannot verify that the main chat received it.'
      : `The main chat received the result of the original dispatched task at ${handoff.receivedAt}. ` +
        (handoff.status === 'reported'
          ? `The main chat wrote its own report of that result at ${handoff.reportedAt}.`
          : 'No report of that result by the main chat is recorded, so say you cannot verify one.') +
        ' This record covers only that task, not follow-up questions.';
  return `\n\n<system-reminder>\nHandoff status recorded by hi harness: ${status} This record does not show whether the user saw or read anything. Mention it only when relevant.\n</system-reminder>`;
}

const profileIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const harnessSchema = z.string().min(1).max(100).refine(isRuntimeKind);
const dispatchInput = z.strictObject({
  harness: harnessSchema
    .optional()
    .describe('Built-in preference (default codex) or exact kind paired with profileId.'),
  profileId: profileIdSchema
    .optional()
    .describe(
      'Requires the matching harness from sidechat_list. Never substitutes a different worker.',
    ),
  permission: z
    .literal('ask')
    .optional()
    .describe('Request Ask mode even if Main Chat has broader access. Omit to inherit.'),
  title: z.string().trim().min(1).max(120).describe('Short title for the Sidechat sidebar.'),
  prompt: z.string().trim().min(1).max(32_000).describe('Concrete instructions for the worker.'),
});
const listInput = z.strictObject({
  view: z
    .literal('profiles')
    .optional()
    .describe('Return available worker IDs and harnesses only. Omit for recent threads.'),
  afterProfileId: profileIdSchema
    .optional()
    .describe('For profiles only, copy nextAfterProfileId from the previous page.'),
  limit: z.number().int().optional().describe('Maximum entries to return (default 15, max 30).'),
});

const definitions: ToolDefinition[] = [
  {
    name: 'sidechat_dispatch',
    description:
      'Start a task in a dedicated Sidechat. For a specific worker, call sidechat_list with view="profiles" and supply both profileId and harness. If unavailable, report that to the user. Without profileId a missing harness falls back to the first configured worker. Use sidechat_list to check progress.',
    inputSchema: z.toJSONSchema(dispatchInput, {
      target: 'draft-7',
    }) as ToolDefinition['inputSchema'],
  },
  {
    name: 'sidechat_list',
    description:
      'List recent sidechat workers and handoffs, or choose view="profiles" to find exact dispatch targets. When reporting a received result to the user, include its resultRef in request_output.evidenceRefs. Do not cite a result just to mention the worker.',
    inputSchema: z.toJSONSchema(listInput, { target: 'draft-7' }) as ToolDefinition['inputSchema'],
  },
];

// Only advertise unambiguous pairs that the dispatch schema can accept.
function dispatchProfiles(sources: readonly DispatchProfile[]) {
  const byId = new Map<string, DispatchProfile | null>();
  for (const source of sources) {
    const { profileId, kind } = source;
    if (
      byId.has(profileId) ||
      !profileIdSchema.safeParse(profileId).success ||
      !harnessSchema.safeParse(kind).success
    )
      byId.set(profileId, null);
    else byId.set(profileId, { profileId, kind });
  }
  return byId;
}

export function createSidechatDispatchToolService(deps: SidechatDispatchDeps): ToolService {
  async function mainPermission(
    context: RequestContext,
    invocation: Parameters<ToolService['invoke']>[1],
  ) {
    const { origin } = invocation;
    if (
      origin?.permission === undefined ||
      origin.runId !== invocation.runId ||
      origin.conversationId !== (await deps.mainConversation(context)).conversationId
    )
      throw new ApplicationError('unavailable', 'Dispatch requires a verified Main Chat run');
    return origin.permission;
  }
  return {
    async list() {
      return definitions;
    },
    async invoke(context, invocation) {
      const { name, callId, input } = invocation;
      if (name === 'sidechat_list') {
        const parsed = listInput.safeParse(input ?? {});
        if (!parsed.success || (parsed.data.afterProfileId && !parsed.data.view))
          throw new ApplicationError(
            'invalid_request',
            'Expected an integer limit and an optional profiles view with its cursor',
          );
        const limit = Math.min(Math.max(parsed.data.limit ?? 15, 1), 30);
        if (parsed.data.view === 'profiles') {
          await mainPermission(context, invocation);
          const byId = dispatchProfiles(await deps.historySources(context));
          const after = parsed.data.afterProfileId ?? '';
          const ids = [...byId.keys()].filter((id) => id > after && byId.get(id)).sort();
          const profiles = ids
            .slice(0, limit)
            .map((profileId) => ({ profileId, harness: byId.get(profileId)!.kind }));
          return {
            callId,
            isError: false,
            output: {
              count: profiles.length,
              profiles,
              ...(ids.length > limit && { nextAfterProfileId: ids[limit - 1]! }),
            },
          };
        }
        const ws = await deps.sidechats(context, { limit });
        const threads = ws.sessions
          .filter((s) => !s.archived && !s.external)
          .slice(0, limit)
          .map((s) => ({
            conversationId: s.conversationId,
            title: s.title,
            harness: s.runtimeKind ?? s.sourceLabel ?? 'unknown',
            sourceLabel: s.sourceLabel ?? null,
            external: Boolean(s.external),
            repo: s.repo ?? null,
            branch: s.branch ?? null,
            status: s.status ?? 'done',
            handoff: s.handoff ?? null,
            ...(s.handoff?.status === 'received' && {
              resultRef: sidechatResultRef(s.handoff.turnId),
            }),
            toolCount: s.toolCount ?? null,
            patchedFileCount: s.patchedFileCount ?? null,
            summaryLine: s.summaryLine ?? null,
            createdAt: s.createdAt,
          }));
        return { callId, isError: false, output: { count: threads.length, threads } };
      }

      if (name !== 'sidechat_dispatch')
        throw new ApplicationError('not_found', `Unknown tool: ${name}`);
      const parsed = dispatchInput.safeParse(input);
      if (
        !parsed.success ||
        (parsed.data.profileId
          ? !parsed.data.harness
          : !runtimeKinds.some((kind) => kind === (parsed.data.harness ?? 'codex')))
      ) {
        throw new ApplicationError(
          'invalid_request',
          'Expected a title (1–120 characters), a prompt (1–32000 characters), an optional built-in harness or exact profileId and harness, and optional permission "ask".',
        );
      }
      const { harness: requestedHarness = 'codex', title, prompt, profileId } = parsed.data;
      const inherited = await mainPermission(context, invocation);
      const requestedPermission = parsed.data.permission ?? inherited;
      const sources = await deps.historySources(context);
      const profile = profileId
        ? dispatchProfiles(sources).get(profileId)
        : (sources.find((s) => s.kind === requestedHarness) ?? sources[0]);
      if (profileId && profile?.kind !== requestedHarness)
        throw new ApplicationError(
          'unavailable',
          'Exact worker profile is unavailable. Check sidechat_list with view="profiles".',
        );
      if (!profile) {
        throw new ApplicationError(
          'unavailable',
          `No sidechat runtime available for "${requestedHarness}". Connect a harness in Settings → Runtime.`,
        );
      }

      const draft = await deps.createDraft(
        context,
        profile.profileId,
        randomUUID(),
        requestedPermission,
      );
      const { conversationId, permission } = draft;
      if (
        profileId &&
        (draft.purpose !== 'history' ||
          draft.profileId !== profileId ||
          draft.kind !== requestedHarness)
      )
        throw new ApplicationError('unavailable', 'Exact worker profile was not confirmed');
      if (permission !== (requestedPermission ?? undefined) && permission !== 'ask')
        throw new ApplicationError('unavailable', 'Worker permission was not confirmed');
      await deps.rename(context, conversationId, title);
      // Wait for durable queue acceptance. Execution continues independently of Main Chat.
      await deps.append(
        context,
        {
          conversationId,
          clientMessageId: randomUUID(),
          text: prompt,
          ...(profileId && { dispatchProfile: { profileId, kind: requestedHarness } }),
        },
        permission ?? null,
      );
      // Watch dispatched worker completion until terminal delivery to Main Chat is acknowledged.
      // Never drop long-running (>10m) workers; back off polling cadence gracefully while active.
      if (deps.getSnapshot && deps.notifyMainOnComplete) {
        const getSnapshot = deps.getSnapshot;
        const notifyMain = deps.notifyMainOnComplete;
        const startedAt = Date.now();
        let delivered = false;
        let inFlight = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const nextDelayMs = () => {
          if (deps.pollIntervalMs !== undefined) return deps.pollIntervalMs;
          const elapsed = Date.now() - startedAt;
          if (elapsed < 2 * 60_000) return 2_000;
          if (elapsed < 15 * 60_000) return 5_000;
          return 15_000;
        };

        const scheduleNext = () => {
          if (delivered) return;
          timer = setTimeout(() => void check(), nextDelayMs());
          timer.unref?.();
        };

        const check = async () => {
          if (delivered || inFlight) return;
          inFlight = true;
          try {
            const snap = await getSnapshot(context, conversationId);
            if (!snap) {
              scheduleNext();
              return;
            }
            if (!TERMINAL_WORKER_STATUSES.has(snap.status) || !snap.turnId) {
              scheduleNext();
              return;
            }
            await notifyMain(context, {
              sidechatId: conversationId,
              turnId: snap.turnId,
              title,
              harness: profile.kind,
              status: snap.status,
              replyText: snap.replyText.slice(0, 4000),
            });
            delivered = true;
            if (timer) clearTimeout(timer);
          } catch {
            // Transient snapshot or delivery error: keep watching until terminal delivery succeeds.
            scheduleNext();
          } finally {
            inFlight = false;
          }
        };

        scheduleNext();
      }
      return {
        callId,
        isError: false,
        output: {
          ok: true,
          conversationId,
          title,
          harness: profile.kind,
          requestedHarness,
          actualHarness: profile.kind,
          permission: permission ?? null,
          profileId: profile.profileId,
          ...(parsed.data.permission && { requestedPermission: parsed.data.permission }),
          ...(permission && permission !== requestedPermission
            ? { permissionFallback: 'ask' }
            : {}),
          status: 'running',
          message: profileId
            ? `Dispatched to ${profileId} (${profile.kind}). Track progress in the Sidechat sidebar.`
            : profile.kind === requestedHarness
              ? `Dispatched to ${profile.kind}. Track progress in the Sidechat sidebar.`
              : `Requested ${requestedHarness} was unavailable. Dispatched to ${profile.kind} instead.`,
        },
      };
    },
  };
}
