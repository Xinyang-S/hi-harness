import type { PetAction, PetDefinition } from '@hi-harness/contracts';

// Inspect the authored steps, including repeated cells that playback can coalesce.
export function petTimeline(definition: PetDefinition, action: PetAction, choice?: number) {
  const motion = definition.clips[action] ?? definition.clips.working;
  const sequences = [motion, ...(motion.variants ?? [])];
  const selected = typeof motion.selection === 'number' ? motion.selection : 0;
  const index = choice !== undefined && sequences[choice] ? choice : selected;
  const clip = sequences[index]!;
  let total = 0;
  const steps = clip.frames.map((frame, i) => {
    const start = total;
    const duration = clip.durationsMs[i]!;
    total += duration;
    return { frame, start, duration, end: total };
  });
  return {
    steps,
    total,
    atlas: clip.atlas ?? definition.atlas,
    index,
    count: sequences.length,
    selection: motion.selection ?? 0,
    usesWorking: action === 'sleeping' && !definition.clips.sleeping,
  };
}

// A single preview stops on its final step, even after a suspended tab wakes.
export function stepAt(timeline: ReturnType<typeof petTimeline>, elapsed: number) {
  const index = timeline.steps.findIndex(({ end }) => elapsed < end);
  return index === -1 ? timeline.steps.length - 1 : index;
}
