import { randomUUID } from 'node:crypto';
import {
  ApplicationError,
  PromptTemplateChangeSchema,
  promptTemplateLimits,
  type PromptTemplate,
  type PromptTemplateChange,
  type PromptTemplateList,
} from '@hi-harness/contracts';
import type { StorageTransaction } from '@hi-harness/storage';

const collection = 'personal-prompt-templates';

export async function promptTemplates(
  tx: StorageTransaction,
  principalId: string,
  change?: PromptTemplateChange,
): Promise<PromptTemplateList> {
  const row = await tx.get<PromptTemplate[]>(collection, principalId);
  const items = [...(row?.value ?? [])];
  const revision = row?.revision ?? 0;
  if (change === undefined) return { items, revision };
  const input = PromptTemplateChangeSchema.safeParse(change);
  if (!input.success) throw new ApplicationError('invalid_request', 'Invalid template change');
  const command = input.data;
  if (command.expectedRevision !== revision)
    throw new ApplicationError('conflict', 'Template list changed');
  if (command.action === 'create') {
    if (items.length >= promptTemplateLimits.count)
      throw new ApplicationError('too_large', 'Template limit reached');
    items.unshift({ ...command.template, id: randomUUID() });
  } else {
    const index = items.findIndex((item) => item.id === command.id);
    if (index === -1) throw new ApplicationError('not_found', 'Template not found');
    if (command.action === 'remove') items.splice(index, 1);
    else items[index] = { ...command.template, id: command.id };
  }
  // Keep a revision even when deleting the last template to reject stale first writes.
  const saved = await tx.put(collection, {
    id: principalId,
    expectedRevision: row?.revision ?? null,
    value: items,
  });
  return { items, revision: saved.revision };
}
