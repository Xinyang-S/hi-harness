import { createHash, randomUUID } from 'node:crypto';
import {
  ApplicationError,
  backgroundPauseFor,
  dataScopeKey,
  hostTimezone,
  type BackgroundAdmissionCheck,
  type RequestContext,
  type SessionReferenceProvider,
  type WorkMemoryReview,
  type WorkMemoryRule,
  type WorkMemorySync,
} from '@hi-harness/contracts';
import type { MemorySource } from '@hi-harness/memory/generation';
import type { StorageService } from '@hi-harness/storage';

const collection = 'work-memory-sync';
const interval = 15 * 60_000;
const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
type StoredRule = WorkMemoryRule & { identity: string; seen: string[] };
type Dependencies = {
  storage: StorageService;
  authorize(context: RequestContext): Promise<void>;
  providers(context: RequestContext): SessionReferenceProvider[];
  canStart: BackgroundAdmissionCheck;
  generate(context: RequestContext, messages: MemorySource[], signal: AbortSignal): Promise<void>;
  now?: () => number;
};
function visible({ identity: _identity, seen: _seen, ...rule }: StoredRule): WorkMemoryRule {
  return rule;
}
class OversizedThread extends Error {}

export function createWorkMemorySync(deps: Dependencies) {
  const now = deps.now ?? Date.now;
  const active = new Map<string, AbortController>();
  // Short-lived consent receipts hold fingerprints only. A consumed review cannot re-enable a revoked rule.
  const previews = new Map<string, { token: string; digest: string; expires: number }>();
  const scopeKey = (context: RequestContext) =>
    JSON.stringify([dataScopeKey(context.scope), context.principalId]);
  const recordId = (context: RequestContext) => fingerprint(context.principalId);
  const sources = (context: RequestContext) =>
    deps
      .providers(context)
      .filter((provider) => provider.readWorkMemory && provider.id.startsWith('codex:'));
  const rules = (context: RequestContext) =>
    deps.storage.transaction(
      context,
      async (tx) => (await tx.get<StoredRule[]>(collection, recordId(context)))?.value ?? [],
    );
  const update = (context: RequestContext, transform: (rules: StoredRule[]) => StoredRule[]) =>
    deps.storage.transaction(context, async (tx) => {
      const id = recordId(context);
      const previous = await tx.get<StoredRule[]>(collection, id);
      const next = transform(previous?.value ?? []);
      if (next.length)
        await tx.put(collection, { id, expectedRevision: previous?.revision ?? null, value: next });
      else if (previous) await tx.delete(collection, id);
      return next;
    });
  function assertOwner(context: RequestContext) {
    if (context.delegationRef || context.principalId !== context.scope.accountId)
      throw new ApplicationError('forbidden', 'Only the account owner can sync work memories');
  }
  async function inspect(context: RequestContext, sourceId: string, threadId: string) {
    const provider = sources(context).find((source) => source.id === sourceId);
    if (!provider?.readWorkMemory)
      throw new ApplicationError('not_found', 'Work memory source unavailable');
    const thread = await provider.readWorkMemory(threadId);
    if (thread.id !== threadId || !thread.messages.length)
      throw new ApplicationError('not_found', 'No user messages available');
    if (
      thread.messages.length > 2048 ||
      thread.messages.some((message) => message.text.length > 32000) ||
      thread.messages.reduce((total, message) => total + message.text.length, 0) > 4000000
    )
      throw new OversizedThread();
    const messages = thread.messages.map((message) => ({
      ...message,
      key: fingerprint([message.id, message.text]),
    }));
    const identity = fingerprint([
      scopeKey(context),
      sourceId,
      threadId,
      thread.cwd,
      thread.messages[0]?.id,
    ]);
    const review: WorkMemoryReview = {
      sourceId,
      threadId,
      title: thread.title.trim().slice(0, 240) || threadId,
      userMessages: messages.length,
      review: fingerprint([identity, thread.title, messages.map((message) => message.key)]),
    };
    return { review, identity, messages };
  }
  const manage: WorkMemorySync = async (context, input) => {
    assertOwner(context);
    await deps.authorize(context);
    let review: WorkMemoryReview | undefined;
    let current: StoredRule[];
    if (input.action === 'list' || input.action === 'preview' || input.action === 'enable') {
      if (input.action === 'list') current = await rules(context);
      else {
        const target = fingerprint([scopeKey(context), input.sourceId, input.threadId]);
        const receipt = previews.get(target);
        if (input.action === 'enable') {
          if (!receipt || receipt.token !== input.review || receipt.expires <= now())
            throw new ApplicationError('conflict', 'Review the thread again');
          previews.delete(target);
        }
        const thread = await inspect(context, input.sourceId, input.threadId).catch((error) => {
          if (error instanceof OversizedThread)
            throw new ApplicationError('invalid_request', 'Thread too large');
          throw new ApplicationError('not_found', 'Work memory source unavailable');
        });
        await deps.authorize(context);
        if (input.action === 'preview') {
          const token = fingerprint(randomUUID());
          for (const [key, item] of previews) if (item.expires <= now()) previews.delete(key);
          if (previews.size >= 64) previews.delete(previews.keys().next().value!);
          previews.set(target, {
            token,
            digest: thread.review.review,
            expires: now() + 5 * 60_000,
          });
          review = { ...thread.review, review: token };
          current = await rules(context);
        } else {
          if (!receipt || receipt.expires <= now() || receipt.digest !== thread.review.review)
            throw new ApplicationError('conflict', 'Review the updated thread');
          current = await update(context, (rows) => {
            if (
              rows.length >= 8 ||
              rows.some(
                (rule) => rule.sourceId === input.sourceId && rule.threadId === input.threadId,
              )
            )
              throw new ApplicationError('conflict', 'Review existing subscriptions');
            const enabledAt = new Date(now()).toISOString();
            return [
              ...rows,
              {
                id: randomUUID(),
                revision: randomUUID(),
                sourceId: input.sourceId,
                threadId: input.threadId,
                title: thread.review.title,
                identity: thread.identity,
                seen: input.includeExisting ? [] : thread.messages.map((message) => message.key),
                enabledAt,
                nextCheck: enabledAt,
                paused: false,
                processed: 0,
                status: 'waiting',
              },
            ];
          });
        }
      }
    } else {
      current = await update(context, (rows) => {
        const rule = rows.find(
          (value) => value.id === input.id && value.revision === input.revision,
        );
        if (
          !rule ||
          (rule.paused && input.action === 'check') ||
          (rule.status === 'changed' && input.action !== 'revoke')
        )
          throw new ApplicationError('conflict', 'Refresh work memory settings');
        if (input.action === 'revoke') return rows.filter((value) => value !== rule);
        return rows.map((value) =>
          value !== rule
            ? value
            : {
                ...rule,
                revision: randomUUID(),
                paused: input.action === 'pause',
                nextCheck: new Date(now()).toISOString(),
                status: 'waiting',
              },
        );
      });
      active.get(scopeKey(context) + input.id)?.abort();
    }
    return {
      rules: current.map(visible),
      sources: sources(context).map((source) => source.id),
      ...(review ? { review } : {}),
    };
  };

  // One due thread per ordinary memory sweep. Selection is by deadline so a failing source cannot block others.
  async function sweep(context: RequestContext, shutdown: AbortSignal) {
    if (
      shutdown.aborted ||
      context.principalId !== context.scope.accountId ||
      context.delegationRef
    )
      return;
    const rule = (await rules(context))
      .filter((row) => !row.paused && Date.parse(row.nextCheck) <= now())
      .sort((a, b) => a.nextCheck.localeCompare(b.nextCheck))[0];
    if (!rule) return;
    const key = scopeKey(context) + rule.id;
    if (active.has(key)) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([shutdown, controller.signal]);
    active.set(key, controller);
    const valid = async () => {
      await deps.authorize(context);
      if (backgroundPauseFor(await deps.canStart(context))) return false;
      return (
        (await rules(context)).some(
          (row) => row.id === rule.id && row.revision === rule.revision && !row.paused,
        ) && !signal.aborted
      );
    };
    const finish = async (status: StoredRule['status'], seen?: string[], processed = 0) => {
      if (signal.aborted) return;
      await update(context, (rows) =>
        rows.map((row) =>
          row.id !== rule.id || row.revision !== rule.revision
            ? row
            : {
                ...row,
                status,
                processed: row.processed + processed,
                seen: seen ?? row.seen,
                paused: status === 'changed' || status === 'tooLarge',
                lastCheck: new Date(now()).toISOString(),
                nextCheck: new Date(
                  now() + (status === 'catchingUp' ? 60000 : interval),
                ).toISOString(),
              },
        ),
      );
    };
    let failure: StoredRule['status'] = 'unavailable';
    try {
      if (!(await valid())) return;
      const thread = await inspect(context, rule.sourceId, rule.threadId);
      if (!(await valid())) return;
      if (rule.identity !== thread.identity) return await finish('changed');
      const seen = new Set(rule.seen);
      const unseen = thread.messages.filter((message) => !seen.has(message.key));
      const batch = unseen.slice(0, 8);
      const conversationId = 'codex:' + thread.identity;
      const messages = batch.map(({ key, text, createdAt }): MemorySource => {
        const at =
          createdAt && Number.isFinite(Date.parse(createdAt))
            ? new Date(createdAt).toISOString()
            : rule.enabledAt;
        return {
          sourceId: 'work:' + fingerprint([thread.identity, key]),
          conversationId,
          role: 'user',
          text,
          origin: 'platform',
          preferenceEligible: false,
          sourceTime: at,
          receivedAt: at,
          timezone: hostTimezone(),
          sourceConversation: {
            app: 'Codex',
            connectionId: rule.sourceId,
            id: rule.threadId,
            title: rule.title,
          },
        };
      });
      if (messages.length) {
        failure = 'failed';
        await deps.generate(context, messages, signal);
        for (const message of batch) seen.add(message.key);
      }
      const retained = thread.messages
        .filter((message) => seen.has(message.key))
        .map((message) => message.key);
      await finish(unseen.length > batch.length ? 'catchingUp' : 'current', retained, batch.length);
    } catch (error) {
      await finish(error instanceof OversizedThread ? 'tooLarge' : failure);
    } finally {
      active.delete(key);
    }
  }
  return { manage, sweep };
}
