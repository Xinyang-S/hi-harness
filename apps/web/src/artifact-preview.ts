import type { ArtifactPreview, ConversationArtifact } from '@hi-harness/contracts';

export const markdownLimit = 48 * 1024;
const sourcePageSize = 12 * 1024;

export function artifactMatches(items: readonly ConversationArtifact[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((item) => {
    const text = [item.title, item.summary, item.subtype, item.type, ...(item.tags ?? [])]
      .join(' ')
      .toLowerCase();
    return words.every((term) => text.includes(term));
  });
}

export function sourcePage(text: string, page: number) {
  const pages = Math.max(1, Math.ceil(text.length / sourcePageSize));
  const index = Math.max(0, Math.min(page, pages - 1));
  function boundary(at: number) {
    const before = text.charCodeAt(at - 1),
      after = text.charCodeAt(at);
    if (
      (before === 13 && after === 10) ||
      (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff)
    )
      return at - 1;
    return at;
  }
  return {
    index,
    pages,
    text: text.slice(boundary(index * sourcePageSize), boundary((index + 1) * sourcePageSize)),
  };
}

const raster = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
]);

export type Preview =
  | { kind: 'unavailable'; tooLarge?: boolean }
  | { kind: 'link'; href: string }
  | { kind: 'file'; blob: Blob; filename: string; format: 'image' | 'audio' }
  | {
      kind: 'file';
      blob: Blob;
      filename: string;
      format: 'text' | 'markdown' | 'html';
      content: string;
    };

function filename(title: string, extension: string) {
  const name = title
    .replace(/\.(?:txt|html?|md|jpe?g|png|gif|webp|wav)$/i, '')
    .replace(/[^a-zA-Z0-9\u3400-\u9fff_-]+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();
  const base = !name || /^(?:con|aux|nul|prn|com\d|lpt\d)$/i.test(name) ? 'artifact' : name;
  return base + '.' + extension;
}

// Only the scoped preview response supplies bytes or a destination. Metadata paths
// and URLs must never turn into browser requests or active documents.
export function preparePreview(title: string, preview: ArtifactPreview): Preview {
  switch (preview.kind) {
    case 'link': {
      try {
        if (!/^https?:\/\/[^\s@\\/?#]+(?:[/?#][^\s\\]*)?$/i.test(preview.url))
          return { kind: 'unavailable' };
        return { kind: 'link', href: new URL(preview.url).href };
      } catch {
        return { kind: 'unavailable' };
      }
    }
    case 'text':
    case 'html':
    case 'markdown': {
      if (typeof preview.content !== 'string') return { kind: 'unavailable' };
      return {
        kind: 'file',
        format: preview.kind,
        content: preview.content,
        filename: filename(title, preview.kind === 'markdown' ? 'md' : 'txt'),
        blob: new Blob([preview.content], { type: 'text/plain;charset=utf-8' }),
      };
    }
    case 'audio':
    case 'image': {
      const extension =
        preview.kind === 'audio'
          ? preview.mimeType === 'audio/wav'
            ? 'wav'
            : undefined
          : raster.get(preview.mimeType);
      if (!extension || !preview.base64) return { kind: 'unavailable' };
      try {
        const bytes = Uint8Array.from(atob(preview.base64), (c) => c.charCodeAt(0));
        if (!bytes.length) return { kind: 'unavailable' };
        return {
          kind: 'file',
          format: preview.kind,
          filename: filename(title, extension),
          blob: new Blob([bytes], { type: preview.mimeType }),
        };
      } catch {
        return { kind: 'unavailable' };
      }
    }
    case 'unavailable':
      return { kind: 'unavailable', tooLarge: preview.reasonCode === 'too_large' };
    default:
      return { kind: 'unavailable' };
  }
}
