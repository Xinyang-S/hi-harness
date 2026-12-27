import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import type { AgentView } from '@hi-harness/contracts';
import type { createChatClient } from './chat.js';
import { GatewayClientError } from './client.js';

type AgentClient = Pick<
  ReturnType<typeof createChatClient>,
  'agents' | 'createAgent' | 'renameAgent'
>;

const validId = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[A-Za-z0-9_.:-]{1,160}$/.test(value) &&
  value !== '.' &&
  value !== '..';

function changes(args: string[], creating: boolean) {
  const string = { type: 'string', multiple: true } as const;
  let values;
  try {
    values = parseArgs({ args, options: { name: string, 'request-id': string } }).values;
  } catch {
    throw new Error('Invalid agent options. Run hh --help for usage.');
  }
  const names = values.name;
  const name = names?.[0];
  if (
    !name?.trim() ||
    names?.length !== 1 ||
    name.length > 120 ||
    /[\u0000-\u001f\u007f-\u009f]/.test(name)
  )
    throw new Error('Provide one --name with 1 to 120 characters and no control characters.');
  const ids = values['request-id'];
  if (ids && !creating) throw new Error('--request-id applies only to agent create.');
  if (ids && (ids.length !== 1 || !validId(ids[0])))
    throw new Error(
      'Provide one --request-id using up to 160 letters, digits, dots, underscores, colons or hyphens.',
    );
  return { name: name.trim(), requestId: ids?.[0] };
}

function summary(agent: AgentView) {
  if (
    !agent ||
    !validId(agent.agentId) ||
    typeof agent.name !== 'string' ||
    !agent.name.trim() ||
    agent.name.length > 120 ||
    typeof agent.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(agent.createdAt)) ||
    typeof agent.accountId !== 'string' ||
    !agent.accountId
  )
    throw new Error('Invalid assistant response');
  return {
    agentId: agent.agentId,
    name: agent.name,
    createdAt: agent.createdAt,
    ...(agent.usesDefaultName === true && { usesDefaultName: true }),
  };
}

// Keep a single JSON record even for names containing line, terminal or bidi controls.
function output(value: unknown) {
  return JSON.stringify(value).replace(
    /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

function rejected(error: unknown) {
  return error instanceof GatewayClientError && [400, 401, 403, 404].includes(error.status);
}

function status(error: unknown) {
  return error instanceof GatewayClientError && Number.isInteger(error.status)
    ? ' (HTTP ' + error.status + ')'
    : '';
}

export async function agentCommand(
  command: string | undefined,
  args: string[],
  connect: () => AgentClient,
  selectedAgentId: string,
): Promise<string> {
  if (command === 'list') {
    if (args.length) throw new Error('Usage: hh agent list');
    const client = connect();
    try {
      const { items } = await client.agents();
      const rows = items.map(summary);
      const ids = new Set(rows.map((row) => row.agentId));
      if (
        ids.size !== rows.length ||
        !ids.has(selectedAgentId) ||
        new Set(items.map((row) => row.accountId)).size !== 1
      )
        throw new Error('Inconsistent assistant directory');
      return output({ selectedAgentId, items: rows });
    } catch (error) {
      throw new Error(
        'Could not list assistants' +
          status(error) +
          '. Check HH_AGENT_ID and the account connection.',
      );
    }
  }
  if (command === 'create') {
    const { name, requestId = randomUUID() } = changes(args, true);
    const client = connect();
    try {
      // An idempotent retry may return an assistant that has since been renamed.
      return output({ requestId, ...summary(await client.createAgent(name, requestId)) });
    } catch (error) {
      if (rejected(error))
        throw new Error(
          'Assistant creation rejected' +
            status(error) +
            '. Check the selected account and arguments.',
        );
      if (error instanceof GatewayClientError && error.status === 409)
        throw new Error(
          'Assistant creation conflict (HTTP 409). Check the request ID, original name and account limit.',
        );
      throw new Error(
        'Assistant creation unconfirmed' +
          status(error) +
          '. Retry with the same account, original name and --request-id=' +
          requestId,
      );
    }
  }
  if (command === 'rename') {
    const [id, ...options] = args;
    if (!validId(id) || id.startsWith('-'))
      throw new Error('Usage: hh agent rename <agentId> --name NAME');
    const { name } = changes(options, false);
    const client = connect();
    try {
      const result = summary(await client.renameAgent(id, name));
      if (result.agentId !== id || result.name !== name)
        throw new Error('Unexpected rename receipt');
      return output(result);
    } catch (error) {
      if (rejected(error))
        throw new Error(
          'Assistant rename rejected' +
            status(error) +
            '. Check the account and assistant ID with hh agent list.',
        );
      throw new Error(
        'Assistant rename unconfirmed' + status(error) + '. Run hh agent list before retrying.',
      );
    }
  }
  throw new Error('Unknown agent command. Run hh --help for usage.');
}
