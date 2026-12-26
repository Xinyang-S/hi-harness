import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { ApplicationError, dataScopeKey, type RequestContext } from '@hi-harness/contracts';
import type { ConversationService } from '@hi-harness/conversations';
import type { ConfiguredRuntimeHost, RuntimeSubagentActivity } from '@hi-harness/runtime';
import type { SqliteStorageHandle } from '@hi-harness/storage';
type RunResult = NonNullable<Awaited<ReturnType<ConfiguredRuntimeHost['readSubagentResult']>>>;
import { writePrivateTextFile } from '@hi-harness/fs';
import { createPromptService } from '@hi-harness/prompts';
import { pendingChildren } from './subagent-pending.js';
import type { StoredRecord } from '@hi-harness/storage';

type ActivityIdentity = Pick<
  RuntimeSubagentActivity,
  'activityId' | 'kind' | 'conversationId' | 'nativeTurnId'
>;
type RecordValue = {
  activity: RuntimeSubagentActivity;
  context: RequestContext;
  pending: boolean;
  /** A settled start was repeated. A later terminal update may still identify a new result. */
  repeatedStart?: boolean;
  /** A start observed while the previous native result still awaits its receipt. */
  nextStart?: RuntimeSubagentActivity;
  /** A reusable running status alone cannot prove a second native input. */
  inputId?: string;
  candidate?: { runId: string; userRequested: boolean };
  /** A terminal update has its own ID. Keep the start identity for replay detection. */
  start?: ActivityIdentity;
  /** Keep just the previous start while polling its successor. */
  deliveredStart?: ActivityIdentity;
  lastDeliveredRunId?: string;
  /** Older rows could inherit userRequested across unrelated interactions on the same thread. */
  requestedRunId?: string;
  result?: RunResult;
  resultPath?: string;
  suppressed?: string;
};
function identity({
  activityId,
  conversationId,
  kind,
  nativeTurnId,
}: ActivityIdentity): ActivityIdentity {
  return { activityId, conversationId, kind, ...(nativeTurnId ? { nativeTurnId } : {}) };
}

function sameActivity(previous: ActivityIdentity, next: ActivityIdentity) {
  return (
    previous.activityId === next.activityId &&
    previous.conversationId === next.conversationId &&
    previous.kind === next.kind &&
    (!previous.nativeTurnId || !next.nativeTurnId || previous.nativeTurnId === next.nativeTurnId)
  );
}

function repeatedStart(prior: RuntimeSubagentActivity, next: RuntimeSubagentActivity) {
  // Once a terminal status closed the previous delegation, a different
  // parent can legitimately start this child again. History may lag behind.
  return !(
    next.activityIdKind === 'status' &&
    next.parentRunId &&
    next.parentRunId !== prior.parentRunId &&
    (prior.kind === 'completed' || prior.kind === 'interrupted')
  );
}

const collection = 'runtime-subagent-results';
const baseRetryDelayMs = 5_000;
const maxRetryDelayMs = 60_000;
const contextKey = (context: RequestContext) =>
  JSON.stringify([dataScopeKey(context.scope), context.principalId, context.delegationRef ?? null]);
const queueKey = (context: RequestContext) =>
  JSON.stringify([dataScopeKey(context.scope), context.principalId]);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

// Keep stable native receipts out of the pending-child scan. OpenCode can
// reuse a status ID for separate inputs, even within the same parent.
const activityReceipts = 'runtime-subagent-observed-activities';
function activityReceipt(
  id: string,
  principal: string,
  activity: ActivityIdentity,
  nativeTurnId: string | null,
) {
  const { conversationId, activityId, kind } = activity;
  return digest(JSON.stringify([id, principal, conversationId, nativeTurnId, activityId, kind]));
}

/** 读写共用宿主身份分区，保持已有结果文件路径不变。 */
export function subagentResultDirectory(directory: string, context: RequestContext): string {
  return join(directory, digest(contextKey(context)));
}

/** Receipts outlive the parent Run; the existing conversation queue owns execution and dedup. */
export function createSubagentResults(options: {
  storage: SqliteStorageHandle;
  runtimes: Pick<ConfiguredRuntimeHost, 'readSubagentResult'> &
    Partial<Pick<ConfiguredRuntimeHost, 'historyRoute'>>;
  conversations: ConversationService;
  directory: string;
  modelUsage?: Pick<import('@hi-harness/model-usage').ModelUsageService, 'record'>;
  onError(error: unknown): void;
}) {
  const contexts = new Map<string, RequestContext>();
  const observations = new Set<Promise<void>>();
  // Preserve the order of input observations on a reused native thread.
  // Never hold a transaction open while reading the driver or awaiting a reply.
  const captures = new Map<string, Promise<void>>();
  const draining = new Map<string, Promise<void>>();
  type Retry = { activityKey: string; attempts: number; nextRetryAt: number };
  const retryScopes = new Map<string, Map<string, Retry>>();
  function retriesFor(key: string) {
    let retries = retryScopes.get(key);
    if (!retries) {
      retries = new Map();
      retryScopes.set(key, retries);
    }
    return retries;
  }
  const pending = pendingChildren<RecordValue>(options.storage, collection);
  let closed = false;
  const { storage, runtimes, conversations } = options;
  async function readChild(
    record: RecordValue,
    parent: Awaited<ReturnType<ConversationService['get']>>,
    onInput: (id: string) => void,
  ) {
    const origin = record.context;
    const nativeSession =
      record.activity.nativeSession ??
      (parent.purpose === 'history'
        ? parent.historySession
          ? true
          : ((await runtimes.historyRoute?.(
              origin,
              record.activity.profileId,
              record.activity.parentThreadId,
            )) ?? 'native') === 'native'
        : false);
    return runtimes.readSubagentResult(
      origin,
      record.activity.profileId,
      record.activity.childThreadId,
      {
        ...(nativeSession && {
          nativeSession: true,
          parentThreadId: record.activity.parentThreadId,
        }),
        onInput,
      },
    );
  }

  function assignInput(record: RecordValue, inputId: string | undefined): RecordValue {
    const { candidate, requestedRunId: _previous, ...rest } = record;
    if (!candidate) return record;
    return {
      ...rest,
      ...(inputId && { inputId }),
      activity: {
        ...record.activity,
        parentRunId: candidate.runId,
        userRequested: candidate.userRequested,
      },
      ...(candidate.userRequested && { requestedRunId: candidate.runId }),
    };
  }

  async function rememberInput(row: StoredRecord<RecordValue>) {
    // History can already have an idle result when the first status arrives.
    // Observing a start must never await delivery of its own completion.
    const { context, activity } = row.value;
    const parent = await conversations.get(context, activity.conversationId);
    let inputId: string | undefined;
    const result = await readChild(row.value, parent, (id) => {
      inputId = id;
    });
    // Close waits for this observation. Keep evidence from a read already
    // in flight so a queued status can be reconciled after restart.
    if (!inputId || inputId === row.value.inputId) return;
    if (result && result.nativeId === row.value.lastDeliveredRunId) return;
    // Bind a changed input at the status that observed it. A later replay
    // on another parent cannot claim the same input before the next poll.
    const value = row.value.inputId ? assignInput(row.value, inputId) : { ...row.value, inputId };
    return storage.transaction(context, async (tx) => {
      const current = await tx.get<RecordValue>(collection, row.id);
      if (current?.revision !== row.revision) return;
      return tx.put(collection, { id: row.id, expectedRevision: current.revision, value });
    });
  }

  async function drain(context: RequestContext) {
    if (closed) return;
    const key = queueKey(context);
    const generation = contexts.get(key);
    const retries = retriesFor(key);
    const existing = draining.get(key);
    if (existing) return existing;
    const work = (async () => {
      let cursor: string | undefined;
      let outstanding = false;
      const consume = async (rows: IterableIterator<StoredRecord<RecordValue>>) => {
        for (const row of rows) {
          if (closed) return;
          let record = row.value;
          if (!record.pending || record.context.principalId !== context.principalId) continue;
          // OpenCode can reuse a running notification ID for the next parent run.
          const activityKey = JSON.stringify([
            record.activity.activityId,
            record.activity.parentRunId,
            record.activity.conversationId,
            record.requestedRunId,
          ]);
          const backoff = retries.get(row.id);
          if (backoff && backoff.activityKey === activityKey && Date.now() < backoff.nextRetryAt) {
            outstanding = true;
            continue;
          }
          try {
            const origin = record.context;
            const parent = await conversations
              .get(origin, record.activity.conversationId)
              .catch((error: unknown) => {
                if (error instanceof ApplicationError && error.code === 'not_found') return null;
                throw error;
              });
            if (!parent) {
              retries.delete(row.id);
              continue;
            }
            let missingThread = false;
            let inputId: string | undefined;
            const onInput = (id: string) => {
              inputId = id;
            };
            const result =
              record.result ??
              (await readChild(record, parent, onInput).catch((error: unknown) => {
                if (error instanceof ApplicationError && error.code === 'not_found') {
                  missingThread = true;
                  return null;
                }
                throw error;
              }));
            // A poll can see a newer result while this child's status reads
            // are still establishing its parent. Let other children progress.
            if (captures.has(JSON.stringify([key, row.id]))) {
              outstanding = true;
              continue;
            }
            // Do not change a known owner on a duplicate running status.
            // A different native input proves a new delegation on this child.
            // Older readers expose only the terminal result. Keep their
            // parent-run behavior when neither observation has an input ID.
            const reassigned =
              inputId && record.inputId
                ? inputId !== record.inputId
                : !inputId &&
                  !record.inputId &&
                  result &&
                  result.status !== 'unknown' &&
                  result.nativeId !== record.lastDeliveredRunId;
            if (record.candidate && reassigned) record = assignInput(record, inputId);
            const repeatedResult =
              record.repeatedStart &&
              (!result ||
                result.status === 'unknown' ||
                result.nativeId === record.lastDeliveredRunId);
            if (missingThread || repeatedResult) {
              // A repeated start alone cannot keep a completed parent polling forever.
              // While the parent is running the child may still produce a second result.
              const terminalActivity =
                record.activity.kind === 'completed' || record.activity.kind === 'interrupted';
              let parentActive = false;
              if (!terminalActivity && record.activity.parentRunId) {
                const parentTurn = await conversations
                  .getRun(origin, record.activity.parentRunId)
                  .catch((error: unknown) => {
                    if (error instanceof ApplicationError && error.code === 'not_found')
                      return null;
                    throw error;
                  });
                parentActive =
                  parentTurn !== null &&
                  (parentTurn.state === 'queued' ||
                    parentTurn.state === 'running' ||
                    (!missingThread &&
                      (parentTurn.state === 'starting' ||
                        parentTurn.state === 'awaiting_approval')));
              }
              if (!parentActive) {
                retries.delete(row.id);
                await storage.transaction(origin, async (tx) => {
                  const current = await tx.get<RecordValue>(collection, row.id);
                  if (current?.revision === row.revision)
                    await tx.put(collection, {
                      id: row.id,
                      expectedRevision: current.revision,
                      value: {
                        ...current.value,
                        pending: false,
                        ...(missingThread && { suppressed: 'result_unavailable' }),
                      },
                    });
                });
                continue;
              }
              outstanding = true;
              continue;
            }
            if (!result || result.status === 'unknown') {
              if (inputId && (record !== row.value || !record.inputId)) {
                const observed = { ...record, inputId };
                await storage.transaction(origin, async (tx) => {
                  const current = await tx.get<RecordValue>(collection, row.id);
                  if (current?.revision === row.revision)
                    await tx.put(collection, {
                      id: row.id,
                      expectedRevision: current.revision,
                      value: observed,
                    });
                });
              }
              retries.delete(row.id);
              outstanding = true;
              continue;
            }
            if (result.nativeId === record.lastDeliveredRunId) {
              retries.delete(row.id);
              // A terminal notification can arrive after polling delivered
              // its result. That old result cannot settle a distinct start.
              const terminal =
                record.activity.kind === 'completed' || record.activity.kind === 'interrupted';
              const waitingForNext =
                record.start &&
                (record.deliveredStart
                  ? !sameActivity(record.deliveredStart, record.start)
                  : // Older rows lack a delivered start. A different native turn
                    // cannot close a subsequent interaction on the same thread.
                    record.start.nativeTurnId &&
                    record.activity.nativeTurnId &&
                    record.start.nativeTurnId !== record.activity.nativeTurnId);
              if (!terminal || waitingForNext) {
                outstanding = true;
                continue;
              }
              await storage.transaction(origin, async (tx) => {
                const current = await tx.get<RecordValue>(collection, row.id);
                if (current?.revision === row.revision)
                  await tx.put(collection, {
                    id: row.id,
                    expectedRevision: current.revision,
                    value: { ...current.value, pending: false },
                  });
              });
              continue;
            }
            // Persist the full result before enqueueing. A crash retries the same delivery key.
            const path =
              record.resultPath ??
              join(
                subagentResultDirectory(options.directory, origin),
                digest(row.id + result.nativeId) + '.md',
              );
            const saved = await storage.transaction(origin, async (tx) => {
              const current = await tx.get<RecordValue>(collection, row.id);
              if (!current?.value.pending || current.revision !== row.revision) return null;
              return tx.put(collection, {
                id: row.id,
                expectedRevision: current.revision,
                value: { ...record, result, resultPath: path },
              });
            });
            if (!saved) continue;
            await writePrivateTextFile(
              path,
              result.text || `Subagent ${result.status}; no final text.\n`,
            );
            // Native history confirms the child turn but does not report its usage.
            await options.modelUsage?.record(origin, {
              id:
                'subagent:' +
                digest(JSON.stringify([record.activity.childThreadId, result.nativeId])),
              scenario:
                parent.purpose === 'goal'
                  ? 'goal_chat'
                  : parent.purpose === 'history'
                    ? 'side_chat'
                    : 'main_chat',
              sessionId: parent.conversationId,
              title: parent.title,
              sequence: 1,
            });
            const goal = parent.goalId
              ? await storage.goals.get(origin.scope, parent.goalId)
              : null;
            if (goal?.state === 'paused') {
              outstanding = true;
              continue;
            }
            let suppressed = goal && goal.state !== 'active' ? 'goal_inactive' : undefined;
            let subagentParentTurnId: string | undefined;
            if (record.activity.parentRunId) {
              const turn = await conversations.getRun(origin, record.activity.parentRunId);
              if (turn.state === 'cancelled' || turn.state === 'cancelling')
                suppressed = 'parent_cancelled';
              if (
                !suppressed &&
                record.requestedRunId === record.activity.parentRunId &&
                turn.conversationId === parent.conversationId
              ) {
                const inputs = await conversations.humanInputsForRun(
                  origin,
                  parent.conversationId,
                  record.requestedRunId,
                );
                if (inputs.some((message) => message.messageId === turn.messageId))
                  subagentParentTurnId = turn.turnId;
              }
            }
            const id = 'subagent-' + digest(row.id + result.nativeId);
            if (!suppressed)
              await conversations.deliver(origin, {
                conversationId: parent.conversationId,
                clientMessageId: id,
                wake: 'now',
                ...(subagentParentTurnId && {
                  userAction: 'subagent_result' as const,
                  subagentParentTurnId,
                }),
                displayText: '',
                sourceRef: `subagent:${record.activity.childThreadId}:${result.nativeId}`,
                trigger: {
                  kind: 'platform',
                  sourceId: id,
                  summary: 'Background subagent returned a result',
                },
                text: (
                  await createPromptService().render({
                    id: 'runtime.subagent-result',
                    version: '1.6.0',
                    variables: {
                      status: result.status,
                      resultPath: path,
                      origin: record.activity.userRequested
                        ? 'Continuation of a direct user delegation'
                        : 'Background work result',
                    },
                  })
                ).text,
              });
            await storage.transaction(origin, async (tx) => {
              const current = await tx.get<RecordValue>(collection, row.id);
              if (
                current?.revision !== saved.revision ||
                current.value.result?.nativeId !== result.nativeId
              )
                return;
              const next = current.value.nextStart;
              const start = current.value.start ?? current.value.activity;
              const delivered =
                start.kind === 'started' || start.kind === 'interacted'
                  ? { deliveredStart: identity(start) }
                  : {};
              const settled = {
                ...current.value,
                ...delivered,
                pending: false,
                lastDeliveredRunId: result.nativeId,
                ...(suppressed ? { suppressed } : {}),
              };
              await tx.put(collection, {
                id: row.id,
                expectedRevision: current.revision,
                value: next
                  ? {
                      context: origin,
                      activity: next,
                      ...delivered,
                      ...(next.userRequested && next.parentRunId
                        ? { requestedRunId: next.parentRunId }
                        : {}),
                      pending: true,
                      // Only a reused start can be retired as a replay. A distinct
                      // interaction may still be running after the parent finishes.
                      ...(sameActivity(start, next) &&
                        repeatedStart(current.value.activity, next) && {
                          repeatedStart: true,
                        }),
                      lastDeliveredRunId: result.nativeId,
                    }
                  : settled,
              });
              if (next) outstanding = true;
            });
            retries.delete(row.id);
          } catch (error) {
            // One inaccessible child must not prevent other completed tasks from returning.
            const attempts = (backoff?.activityKey === activityKey ? backoff.attempts : 0) + 1;
            retries.set(row.id, {
              activityKey,
              attempts,
              nextRetryAt:
                attempts < 2
                  ? 0
                  : Date.now() + Math.min(maxRetryDelayMs, baseRetryDelayMs * 2 ** (attempts - 2)),
            });
            outstanding = true;
            options.onError(error);
          }
        }
      };
      const nextPage = pending.scan(context, key);
      do {
        const page = await nextPage(cursor);
        await pending.consume(page.items, consume);
        cursor = page.nextCursor;
      } while (cursor && !closed);
      if (!outstanding && contexts.get(key) === generation) {
        contexts.delete(key);
        pending.idle(key);
      }
    })();
    draining.set(key, work);
    try {
      await work;
    } finally {
      draining.delete(key);
      if (!retries.size || !contexts.has(key)) retryScopes.delete(key);
    }
  }
  const timer = setInterval(() => {
    for (const context of contexts.values()) void drain(context).catch(options.onError);
  }, 5000);
  timer.unref();
  return {
    async observe(context: RequestContext, incoming: RuntimeSubagentActivity) {
      if (closed) return;
      const key = queueKey(context);
      const id = digest(
        incoming.profileId + ':' + incoming.parentThreadId + ':' + incoming.childThreadId,
      );
      const lane = JSON.stringify([key, id]);
      const write = () =>
        storage.transaction(context, async (tx) => {
          let activity = incoming;
          const existing = await tx.get<RecordValue>(collection, id);
          if (existing && existing.value.context.principalId !== context.principalId)
            throw new ApplicationError('forbidden', 'Subagent owner mismatch');
          // A terminal notification can omit the parent. A new interaction must prove its own origin.
          const terminal = activity.kind === 'completed' || activity.kind === 'interrupted';
          const prior = existing?.value.activity;
          // A delayed native item can arrive during a different platform Run.
          // Its current host origin cannot replace a delegation we already know.
          const receipt =
            activity.nativeTurnId || activity.activityIdKind === 'item'
              ? activityReceipt(id, context.principalId, activity, activity.nativeTurnId ?? null)
              : undefined;
          if (receipt && (await tx.get(activityReceipts, receipt))) return;
          // Record each stable item with the observation it identifies. A child
          // can receive several inputs before returning a single native result.
          async function rememberActivity() {
            if (receipt)
              await tx.put(activityReceipts, { id: receipt, expectedRevision: null, value: true });
            // A replay can omit the turn even when the original item included
            // it. Only unversioned inputs consult this additional receipt.
            if (activity.activityIdKind === 'item' && activity.nativeTurnId) {
              const item = activityReceipt(id, context.principalId, activity, null);
              if (!(await tx.get(activityReceipts, item)))
                await tx.put(activityReceipts, { id: item, expectedRevision: null, value: true });
            }
          }
          // Older rows predate item receipts. Recover only identities the
          // stored thread still proves, without borrowing the active parent.
          if (activity.activityIdKind === 'item' && !activity.nativeTurnId && existing) {
            const { start, deliveredStart, nextStart } = existing.value;
            if (
              [prior, start, deliveredStart, nextStart].some(
                (item) => item && sameActivity(item, activity),
              )
            ) {
              await rememberActivity();
              return;
            }
          }
          if (!terminal && existing && prior?.conversationId === activity.conversationId) {
            const { start, nextStart, deliveredStart, lastDeliveredRunId, pending } =
              existing.value;
            const latest = nextStart ?? start ?? prior;
            const parent = nextStart ? nextStart.parentRunId : prior.parentRunId;
            // One platform run owns one native turn. An old item can arrive
            // while its successor is active, even on rows predating receipts.
            const sameParent = !activity.parentRunId || parent === activity.parentRunId;
            const sameTurn =
              !!activity.nativeTurnId && latest.nativeTurnId === activity.nativeTurnId;
            const differentTurn =
              pending &&
              parent &&
              sameParent &&
              latest.nativeTurnId &&
              activity.nativeTurnId &&
              !sameTurn;
            // An interaction proves the child has started. A late, unbound start
            // cannot replace a pending input, even on drivers that omit turn IDs.
            const afterInput = latest.kind === 'interacted' && sameParent;
            const unboundReplay =
              afterInput &&
              !activity.parentRunId &&
              pending &&
              (!existing.value.result || nextStart);
            const lateStart =
              activity.kind === 'started' &&
              (unboundReplay ||
                (afterInput && sameTurn) ||
                (activity.nativeTurnId &&
                  lastDeliveredRunId &&
                  (prior.nativeTurnId === activity.nativeTurnId ||
                    deliveredStart?.nativeTurnId === activity.nativeTurnId ||
                    afterInput)));
            if (differentTurn || lateStart) {
              await rememberActivity();
              return;
            }
            // An additional input can first arrive after its parent stopped.
            // Keep the parent for cancellation even when usage stays in the background.
            if (
              activity.kind === 'interacted' &&
              !activity.parentRunId &&
              activity.userRequested === undefined &&
              pending &&
              parent &&
              sameTurn
            ) {
              const userRequested = nextStart
                ? nextStart.userRequested === true
                : prior.userRequested === true && existing.value.requestedRunId === parent;
              activity = { ...activity, parentRunId: parent, userRequested };
            }
          }
          const matchesPrior = prior && sameActivity(prior, activity);
          const matchesStart =
            !terminal && prior && sameActivity(existing?.value.start ?? prior, activity);
          // After the parent finishes, the execution layer no longer attaches an origin.
          // An unbound replay cannot supersede the recorded delegation or a saved result.
          if ((matchesPrior || matchesStart) && !activity.parentRunId) return;
          if (
            matchesPrior &&
            activity.activityIdKind === 'status' &&
            activity.parentRunId &&
            prior.parentRunId !== activity.parentRunId &&
            existing?.value.pending &&
            !existing.value.result
          ) {
            return tx.put<RecordValue>(collection, {
              id,
              expectedRevision: existing.revision,
              value: {
                ...existing.value,
                candidate: {
                  runId: activity.parentRunId,
                  userRequested: activity.userRequested === true,
                },
              },
            });
          }
          const repeated =
            matchesPrior &&
            prior.parentRunId === activity.parentRunId &&
            (terminal || !!prior.userRequested === !!activity.userRequested);
          // OpenCode can reuse an activity ID within one parent run. Once polling
          // has settled a start, deduplicate its next result by native ID instead.
          if (repeated && (terminal || (existing?.value.pending && !existing.value.result))) return;
          // The current execution can lend its origin to a replayed start. Never
          // replace a saved result or change its delivery payload before the ACK.
          // A later start can claim only a different native result.
          if (
            existing?.value.pending &&
            existing.value.result &&
            prior?.conversationId === activity.conversationId
          ) {
            const next = existing.value.nextStart;
            // Even without a native turn, replaying the original start in its
            // own parent must not displace a distinct queued interaction.
            if (next && matchesStart && prior.parentRunId === activity.parentRunId) return;
            if (
              next &&
              sameActivity(next, activity) &&
              (!activity.parentRunId || next.parentRunId === activity.parentRunId)
            )
              return;
            if (!terminal) {
              // With no reliable turn ID an input cannot claim user usage, but
              // overwriting the queued delegation must not drop its cancellation.
              if (!activity.parentRunId && next?.parentRunId)
                activity = { ...activity, parentRunId: next.parentRunId, userRequested: false };
              await rememberActivity();
              await tx.put(collection, {
                id,
                expectedRevision: existing.revision,
                value: {
                  ...existing.value,
                  nextStart: {
                    ...activity,
                    ...(prior.nativeSession ? { nativeSession: true } : {}),
                  },
                },
              });
            }
            return;
          }
          const previous =
            terminal &&
            existing &&
            (existing.value.pending || (existing.value.repeatedStart && !existing.value.result)) &&
            existing.value.activity.conversationId === activity.conversationId
              ? existing.value
              : undefined;
          const start = previous?.start ?? previous?.activity;
          // Preserve cancellation checks even when an interaction cannot establish usage ownership.
          const parentRunId = activity.parentRunId ?? existing?.value.activity.parentRunId;
          const userRequested =
            activity.userRequested ??
            (parentRunId === previous?.activity.parentRunId &&
              previous?.activity.userRequested === true);
          const requestedRunId = terminal ? previous?.requestedRunId : activity.parentRunId;
          await rememberActivity();
          const saved = await tx.put<RecordValue>(collection, {
            id,
            expectedRevision: existing?.revision ?? null,
            value: {
              context: existing?.value.context ?? context,
              activity: {
                ...activity,
                userRequested,
                ...(activity.nativeSession || existing?.value.activity.nativeSession
                  ? { nativeSession: true }
                  : {}),
                ...(parentRunId ? { parentRunId } : {}),
              },
              ...(userRequested && requestedRunId && parentRunId === requestedRunId
                ? { requestedRunId }
                : {}),
              pending: true,
              ...(start && (start.kind === 'started' || start.kind === 'interacted')
                ? {
                    start: identity(start),
                  }
                : {}),
              ...(existing?.value.deliveredStart && {
                deliveredStart: existing.value.deliveredStart,
              }),
              ...(previous?.inputId && { inputId: previous.inputId }),
              ...(previous?.candidate && { candidate: previous.candidate }),
              ...(matchesStart &&
                existing?.value.lastDeliveredRunId &&
                repeatedStart(prior, activity) && { repeatedStart: true }),
              ...(existing?.value.lastDeliveredRunId
                ? { lastDeliveredRunId: existing.value.lastDeliveredRunId }
                : {}),
            },
          });
          if (!terminal && activity.activityIdKind === 'status') return saved;
        });
      const previous = captures.get(lane);
      const persisted = previous ? previous.then(write, write) : write();
      const capture = persisted.then(async (status) => {
        if (closed) return;
        const markPending = () => {
          contexts.set(key, structuredClone(context));
          pending.observe(key, id);
        };
        markPending();
        if (status) {
          const captured = await rememberInput(status).catch(options.onError);
          // An overlapping poll may lose its revision check to this write.
          // Keep the scope active until a poll sees the new revision.
          if (captured && !closed) markPending();
        }
      });
      if (previous || incoming.activityIdKind === 'status') captures.set(lane, capture);
      // A delivery can wait for its parent. Release the thread before draining.
      const work = capture
        .finally(() => {
          if (captures.get(lane) === capture) captures.delete(lane);
        })
        .then(async () => {
          if (incoming.kind === 'completed' || incoming.kind === 'interrupted')
            await drain(context);
        });
      observations.add(work);
      try {
        await work;
      } finally {
        observations.delete(work);
      }
    },
    async resume(context: RequestContext) {
      if (closed) return;
      contexts.set(queueKey(context), structuredClone(context));
      await drain(context);
    },
    isIdle() {
      return observations.size === 0 && contexts.size === 0 && draining.size === 0;
    },
    async close() {
      closed = true;
      clearInterval(timer);
      await Promise.allSettled([...observations, ...draining.values()]);
      pending.close();
      retryScopes.clear();
      contexts.clear();
    },
  };
}
