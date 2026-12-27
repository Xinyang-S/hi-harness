import {
  ApplicationError,
  type MemoryGenerationSettings,
  type OutputService,
  type RequestContext,
} from '@hi-harness/contracts';
import type { ConversationService } from '@hi-harness/conversations';

export function modelReferenceChecks(
  current: () =>
    | {
        queue: Pick<ConversationService, 'modelReferences'>;
        outputs?: Pick<OutputService, 'settings'>;
      }
    | undefined,
  memorySettings?: (context: RequestContext) => Promise<MemoryGenerationSettings> | undefined,
) {
  async function usage(context: RequestContext, id: string) {
    const runtime = current();
    const review = (await runtime?.outputs?.settings(context))?.reviewModel;
    const chats = await runtime?.queue.modelReferences(context, id);
    return {
      outputReview: !!review && 'configurationId' in review && review.configurationId === id,
      conversations: chats?.conversations ?? [],
      total: chats?.total ?? 0,
    };
  }

  return {
    async references(context: RequestContext, id: string) {
      const references = await usage(context, id);
      const memory = await memorySettings?.(context);
      const graph = memory?.graphModel;
      return {
        ...references,
        memoryGeneration: memory?.model?.configurationId === id,
        memoryGraph: !!graph && 'model' in graph && graph.model.configurationId === id,
      };
    },

    // Preview is advisory. Always read the runtime again when deleting.
    async assertUnused(context: RequestContext, id: string) {
      const { outputReview, total } = await usage(context, id);
      if (outputReview)
        throw new ApplicationError(
          'conflict',
          'Change the output review model before deleting this configuration',
        );
      if (total)
        throw new ApplicationError(
          'conflict',
          'Switch the selected model and wait for related runs to finish before deleting this configuration',
        );
    },
  };
}
