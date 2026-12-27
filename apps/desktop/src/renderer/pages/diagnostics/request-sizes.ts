import type { PromptCaptureSummary } from '@hi-harness/contracts';

export type RequestSize = {
  id: string;
  position: number;
  bytes: number;
  sections: ReadonlyMap<string, number>;
};

// The same operation can include dispatch inputs, model inputs, responses and outbound calls.
// Compare only the last category, retaining positions from the full request list.
export function requestSizes(
  requests: readonly { id: string }[],
  captures: readonly PromptCaptureSummary[],
): RequestSize[] {
  const inputs = new Map<string, PromptCaptureSummary | null>();
  for (const input of captures) {
    if (input.source !== 'provider_request') continue;
    inputs.set(input.id, inputs.has(input.id) ? null : input);
  }
  const result: RequestSize[] = [];
  for (const [position, { id }] of requests.entries()) {
    const input = inputs.get(id);
    if (!input || !id) continue;
    const sections = new Map<string, number>();
    let bytes = 0;
    for (const field of input.sections) {
      if (field.name === 'modelOutput') continue;
      if (sections.has(field.name) || !Number.isSafeInteger(field.bytes) || field.bytes < 0) {
        sections.clear();
        break;
      }
      bytes += field.bytes;
      sections.set(field.name, field.bytes);
    }
    if (sections.size && Number.isSafeInteger(bytes))
      result.push({ id, position, bytes, sections });
  }
  return result;
}

export function initialPair(samples: readonly RequestSize[], selected: string) {
  if (samples.length < 2) return;
  // A request without a retained body is never shown as a zero-size endpoint.
  const index = samples.findIndex((r) => r.id === selected);
  const end = index < 0 ? samples.length - 1 : Math.max(1, index);
  return [samples[end - 1]!, samples[end]!] as const;
}

export function largestChange(samples: readonly RequestSize[]) {
  let largest = 0;
  let pair: readonly [RequestSize, RequestSize] | undefined;
  for (let index = 1; index < samples.length; index++) {
    const a = samples[index - 1]!,
      b = samples[index]!;
    const change = Math.abs(b.bytes - a.bytes);
    if (change > largest) {
      largest = change;
      pair = [a, b];
    }
  }
  return pair;
}

export function sectionChanges(from: RequestSize, to: RequestSize) {
  const names = new Set([...from.sections.keys(), ...to.sections.keys()]);
  return Array.from(names, (name) => {
    const before = from.sections.get(name);
    const after = to.sections.get(name);
    return { name, before, after, delta: (after ?? 0) - (before ?? 0) };
  }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name));
}
