import { parseArgs } from 'node:util';
import type { EventRecord, EventTarget } from '@hi-harness/contracts';
import { eventIdFromRequestId } from '@hi-harness/contracts/event-id';
import type { ChatTransport } from './chat.js';
import { createIngestionClient } from './ingestion.js';
import { GatewayClientError } from './client.js';

const invalid = () => new Error('Invalid activity arguments. See hh --help for usage.');
const inconsistent = () => new Error('Could not verify the Activity record.');
const eventId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const validCursor = (s: unknown): s is string =>
  typeof s === 'string' && /^[\x21-\x7e]{1,2048}$/.test(s);
const tags = ['do', 'wait', 'trash', 'record'];
const failures = [
  'http_error',
  'timeout',
  'connection_error',
  'invalid_response',
  'input_too_large',
  'provider_error',
];
const statuses = ['queued', 'pending', 'accepted'];

// Event IDs are derived from the exact source request ID. Keep that value out
// of argv, output and errors, including a failed lookup.
async function sourceId() {
  if (process.stdin.isTTY) throw invalid();
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 4096) throw invalid();
    chunks.push(chunk);
  }
  const value = new TextDecoder('utf-8', { fatal: true })
    .decode(Buffer.concat(chunks))
    .replace(/\r?\n$/, '');
  if (!value.trim() || /[\r\n\0]/.test(value)) throw invalid();
  return eventIdFromRequestId(value);
}

async function parse(command: string | undefined, args: string[]) {
  if (command === 'show') {
    if (args.length === 1 && args[0] === '--request-id-stdin')
      return { eventId: await sourceId() } as const;
    if (args.length === 2 && args[0] === '--event' && eventId(args[1]))
      return { eventId: args[1] } as const;
    throw invalid();
  }
  if (command !== 'list') throw invalid();
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      limit: { type: 'string' },
      cursor: { type: 'string' },
      'issues-only': { type: 'boolean' },
    },
  });
  if (tokens.some((t) => t.kind !== 'option') || tokens.length !== Object.keys(values).length)
    throw invalid();
  const limit = values.limit ?? '30';
  if (
    !/^(?:[1-9]\d?|100)$/.test(limit) ||
    (values.cursor !== undefined && !validCursor(values.cursor))
  )
    throw invalid();
  return {
    limit: Number(limit),
    cursor: values.cursor,
    issuesOnly: values['issues-only'] ?? false,
  } as const;
}

function label(value: unknown) {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(value)
    ? value
    : null;
}

function instant(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw inconsistent();
  return value;
}

function targetKey(target: EventTarget) {
  if (
    !target ||
    !['main_session', 'goal_session'].includes(target.type) ||
    typeof target.id !== 'string' ||
    !target.id
  )
    throw inconsistent();
  return JSON.stringify([target.type, target.id]);
}

function delivery(record: EventRecord) {
  const delivery = record.delivery;
  if (delivery === undefined) return null;
  if (!delivery || !statuses.includes(delivery.status)) throw inconsistent();
  if (delivery.status === 'pending') {
    if (!['receipt_unconfirmed', 'legacy_receipt_unconfirmed'].includes(delivery.reason))
      throw inconsistent();
    return { status: delivery.status, reason: delivery.reason };
  }
  if (delivery.status === 'accepted') {
    if (!['accepted', 'duplicate'].includes(delivery.receipt?.status)) throw inconsistent();
    return {
      status: delivery.status,
      receipt: delivery.receipt.status,
      receivedAt: instant(delivery.receivedAt),
    };
  }
  return { status: delivery.status };
}

export function inspectActivity(record: EventRecord) {
  const fact = record?.received?.event;
  if (
    !eventId(record?.eventId) ||
    typeof fact?.request_id !== 'string' ||
    !fact.request_id ||
    eventIdFromRequestId(fact.request_id) !== record.eventId
  )
    throw inconsistent();
  const { evaluation, memoryDecision } = record;
  if (
    evaluation !== null &&
    (!evaluation ||
      !['decided', 'pending', 'discarded'].includes(evaluation.status) ||
      !Array.isArray(evaluation.decisions))
  )
    throw inconsistent();
  if (
    memoryDecision !== undefined &&
    (!memoryDecision || !['record', 'trash'].includes(memoryDecision.tag))
  )
    throw inconsistent();
  const reason = evaluation && evaluation.status !== 'decided' ? evaluation.reason : null;
  if (
    (evaluation?.status === 'pending' && !failures.includes(evaluation.reason)) ||
    (evaluation?.status === 'discarded' && reason !== 'input_too_large')
  )
    throw inconsistent();
  const receipt = delivery(record);
  const issues: string[] = [];
  if (evaluation?.status === 'pending') issues.push('decision_pending');
  if (evaluation?.status === 'discarded') issues.push('decision_discarded');
  if (receipt?.status === 'pending') issues.push(receipt.reason);
  const decisions = evaluation?.decisions ?? [];
  const counts = { do: 0, wait: 0, record: 0, trash: 0 };
  const seen = new Set<string>();
  const keys = decisions.map((item) => {
    if (!item || !tags.includes(item.tag)) throw inconsistent();
    const key = targetKey(item.target);
    if (seen.has(key)) throw inconsistent();
    seen.add(key);
    counts[item.tag]++;
    return key;
  });
  const details = new Map<string, string>();
  if (record.handoffs !== undefined) {
    if (!Array.isArray(record.handoffs)) throw inconsistent();
    for (const handoff of record.handoffs) {
      if (!handoff || !statuses.includes(handoff.state)) throw inconsistent();
      const key = targetKey(handoff.target);
      if (details.has(key) || !seen.has(key)) throw inconsistent();
      details.set(key, handoff.state);
    }
  }
  const legacy = receipt?.status === 'pending' && receipt.reason === 'legacy_receipt_unconfirmed';
  const targets = decisions.map(({ target, tag }, index) => {
    const exact = details.get(keys[index]!);
    if (
      exact &&
      (tag !== 'do' ||
        legacy ||
        !receipt ||
        (receipt.status === 'accepted' && exact !== 'accepted'))
    )
      throw inconsistent();
    // A queued or pending event can have a mix of accepted and outstanding
    // targets. Only use an aggregate for a single action or a completed batch.
    const aggregate =
      counts.do === 1 || receipt?.status === 'accepted' ? receipt?.status : undefined;
    const state = tag !== 'do' ? null : legacy ? 'unconfirmed' : (exact ?? aggregate ?? 'unknown');
    return { type: target.type, id: label(target.id), tag, handoff: state };
  });
  return {
    summary: {
      eventId: record.eventId,
      source: label(fact.client?.app),
      receivedAt: instant(record.received.receive_timestamp),
      expiredAt: record.expiredAt === undefined ? null : instant(record.expiredAt),
      evaluation: evaluation?.status ?? null,
      reason,
      counts,
      memory: memoryDecision?.tag ?? null,
      delivery: receipt,
      issues,
    },
    targets,
  };
}

async function read<T>(request: () => Promise<T>) {
  try {
    return await request();
  } catch (error) {
    const status =
      error instanceof GatewayClientError && Number.isInteger(error.status)
        ? ' (HTTP ' + error.status + ')'
        : '';
    throw new Error('Could not read Activity' + status + '.');
  }
}

export async function activityCommand(
  command: string | undefined,
  args: string[],
  connect: () => Pick<ChatTransport, 'request'>,
) {
  let parsed;
  try {
    parsed = await parse(command, args);
  } catch {
    throw invalid();
  }
  const client = createIngestionClient(connect());
  if (parsed.eventId !== undefined) {
    const id = parsed.eventId;
    const record = await read(() => client.event(id));
    if (record?.eventId !== id) throw inconsistent();
    const { summary, targets } = inspectActivity(record);
    return { ...summary, targets };
  }
  const { limit, cursor, issuesOnly } = parsed;
  const page = await read(() => client.events({ limit, ...(cursor && { cursor }) }));
  if (
    !page ||
    !Array.isArray(page.items) ||
    page.items.length > limit ||
    (page.nextCursor !== undefined && (!validCursor(page.nextCursor) || page.nextCursor === cursor))
  )
    throw inconsistent();
  const ids = new Set<string>();
  const all = page.items.map((record) => {
    const { summary } = inspectActivity(record);
    if (ids.has(summary.eventId)) throw inconsistent();
    ids.add(summary.eventId);
    return summary;
  });
  const issues = all.filter((item) => item.issues.length > 0);
  return {
    scanned: all.length,
    withIssues: issues.length,
    items: issuesOnly ? issues : all,
    nextCursor: page.nextCursor ?? null,
  };
}
