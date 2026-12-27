import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import type { createChatClient, MemoryDocument } from './chat.js';
import { GatewayClientError, type createGatewayClient } from './client.js';

type Connection = {
  gateway: Pick<ReturnType<typeof createGatewayClient>, 'me'>;
  chat: Pick<ReturnType<typeof createChatClient>, 'memory' | 'saveMemory'>;
};

const maxLength = 8000;
const invalid = () => new Error('Invalid persona arguments. See hh --help for usage.');
const rejected = () => new Error('The review no longer matches. Run hh persona preview again.');

function options(command: string | undefined, args: string[]) {
  if (command === 'show' && !args.length) return { action: command } as const;
  if (command !== 'preview' && command !== 'apply') throw invalid();
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: { 'text-stdin': { type: 'boolean' }, review: { type: 'string' } },
  });
  if (!values['text-stdin']) throw invalid();
  if (command === 'preview' && tokens.length === 1) return { action: command } as const;
  if (
    command === 'apply' &&
    tokens.length === 2 &&
    values.review &&
    /^[a-f0-9]{64}$/.test(values.review)
  )
    return { action: command, review: values.review } as const;
  throw invalid();
}

async function replacement() {
  if (process.stdin.isTTY) throw new Error('Pipe a UTF-8 Markdown document to stdin.');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of process.stdin) {
      size += chunk.length;
      // Each UTF-16 unit takes at most three bytes in UTF-8, plus an optional BOM.
      if (size > 3 * maxLength + 3) throw invalid();
      chunks.push(chunk);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    if (text.trim() && text.length <= maxLength && !text.includes('\0')) return text;
  } catch {
    // Keep decoder and input details out of the command diagnostic.
  }
  throw new Error('Expected nonblank UTF-8 Markdown with no NUL and at most 8000 UTF-16 units.');
}

// Keep all original line endings in the changed region, including a final newline edit.
export function personaChange(original: string, replacement: string) {
  const before = original.split(/(?<=\n)/);
  const after = replacement.split(/(?<=\n)/);
  let start = 0;
  const length = Math.min(before.length, after.length);
  while (start < length && before[start] === after[start]) start++;
  let end = 0;
  while (end < length - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return {
    firstLine: start + 1,
    before: before.slice(start, before.length - end).join(''),
    after: after.slice(start, after.length - end).join(''),
    unchangedLinesAfter: end,
  };
}

function valid(doc: MemoryDocument) {
  return doc?.file === 'agent' && typeof doc.text === 'string' && doc.text.length <= maxLength;
}

async function read<T>(request: () => Promise<T>) {
  try {
    return await request();
  } catch (error) {
    const status =
      error instanceof GatewayClientError && Number.isInteger(error.status)
        ? ' (HTTP ' + error.status + ')'
        : '';
    throw new Error('Could not read the assistant profile' + status + '.');
  }
}

export async function personaCommand(
  command: string | undefined,
  args: string[],
  connect: () => Connection,
) {
  let parsed;
  try {
    parsed = options(command, args);
  } catch {
    throw invalid();
  }
  const agentId = process.env.HH_AGENT_ID;
  if (!agentId || !/^[A-Za-z0-9_.:-]{1,160}$/.test(agentId))
    throw new Error('Set HH_AGENT_ID to the target assistant ID.');
  const { gateway, chat } = connect();
  const candidate = parsed.action === 'show' ? undefined : await replacement();
  const identity = await read(() => gateway.me());
  if (
    !identity ||
    ![identity.tenantId, identity.accountId, identity.principalId].every(
      (id) => typeof id === 'string' && id.length > 0,
    )
  )
    throw new Error('Could not verify the signed-in account.');
  const doc = await read(() => chat.memory('agent'));
  if (!valid(doc)) throw new Error('Could not verify AGENT.md.');
  const target = {
    accountId: identity.accountId,
    agentId,
    file: 'AGENT.md',
    hasSeparateInstructions: Boolean(doc.configuredSoul),
  };
  if (candidate === undefined)
    return { ...target, source: doc.updatedAt ? 'saved' : 'template', text: doc.text };

  // Bind the review to the selected connection and both complete documents. Only
  // the existing server-side expectedText check arbitrates a concurrent write.
  const review = createHash('sha256')
    .update(
      JSON.stringify([
        'hh-persona-v1',
        new URL(process.env.HH_URL!).origin,
        identity.tenantId,
        identity.accountId,
        identity.principalId,
        agentId,
        doc.text,
        candidate,
      ]),
    )
    .digest('hex');
  if (parsed.action === 'preview') {
    const changed = doc.text !== candidate;
    return {
      ...target,
      originalLength: doc.text.length,
      replacementLength: candidate.length,
      change: changed ? personaChange(doc.text, candidate) : null,
      review: changed ? review : null,
    };
  }
  if (parsed.action !== 'apply' || doc.text === candidate || parsed.review !== review)
    throw rejected();

  let saved;
  try {
    saved = await chat.saveMemory('agent', candidate, doc.text);
  } catch (error) {
    if (error instanceof GatewayClientError && error.status === 409) throw rejected();
  }
  if (!saved || !valid(saved) || saved.text !== candidate)
    throw new Error('Could not confirm the save. Check hh persona show before trying again.');
  return { ...target, saved: true, length: candidate.length };
}

// JSON already escapes C0 controls. Also escape C1 controls and bidi formatting
// so the terminal displays the actual order of the reviewed Markdown.
export function personaJson(result: unknown) {
  return JSON.stringify(result).replace(
    /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (s) => '\\u' + s.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}
