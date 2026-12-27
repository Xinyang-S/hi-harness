import type { AgentView } from '@hi-harness/contracts';
import type { ChatClientInstance } from '../../session/chat-coordinator';

export type AssistantDraft =
  | { kind: 'create'; requestId: string; name: string }
  | { kind: 'rename'; agent: AgentView; name: string };

export function validAssistantName(input: string) {
  const name = input.trim();
  return name.length > 0 && name.length <= 120 && !/[\u0000-\u001f]/u.test(input);
}

export function matchingAssistants(agents: readonly AgentView[], query: string) {
  const fold = (text: string) => text.normalize('NFKC').toLowerCase();
  const term = fold(query.trim());
  const names = agents.map((agent) => fold(agent.name));
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return agents.flatMap((agent, index) => {
    const name = names[index]!;
    const byName = name.includes(term);
    if (!byName && !fold(agent.agentId).includes(term)) return [];
    return [{ agent, showId: !byName || (counts.get(name) ?? 0) > 1 }];
  });
}

export async function saveAssistant(
  client: Pick<ChatClientInstance, 'agents' | 'createAgent' | 'renameAgent'>,
  accountId: string,
  draft: AssistantDraft,
  active: () => boolean,
) {
  if (!validAssistantName(draft.name)) throw new Error('Invalid assistant name.');
  const name = draft.name.trim();
  if (!active()) return;
  let agent: AgentView;
  if (draft.kind === 'create') {
    agent = await client.createAgent(name, draft.requestId);
  } else {
    if (draft.agent.accountId !== accountId) throw new Error('Unexpected account.');
    const { items } = await client.agents();
    if (!active()) return;
    const latest = items.find(
      (item) => item.agentId === draft.agent.agentId && item.accountId === accountId,
    );
    if (!latest) throw new Error('Assistant unavailable.');
    if (latest.name === name) return { agent: latest, conflict: false };
    if (latest.name !== draft.agent.name) return { agent: latest, conflict: true };
    agent = await client.renameAgent(latest.agentId, name);
  }
  if (!active()) return;
  if (
    !agent.agentId ||
    agent.accountId !== accountId ||
    (draft.kind === 'rename' && agent.agentId !== draft.agent.agentId)
  ) {
    throw new Error('Unexpected assistant response.');
  }
  return { agent, conflict: false };
}
