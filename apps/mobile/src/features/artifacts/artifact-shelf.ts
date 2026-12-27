import type { ArtifactPreview, ConversationArtifact } from '@hi-harness/contracts';
import { toByteArray } from 'base64-js';
import { strToU8, zipSync } from 'fflate';

export const maxFiles = 8;
export const maxBytes = 4 * 1024 * 1024;

export function filterArtifacts(items: readonly ConversationArtifact[], query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return items;
  return items.filter((item) => {
    const description = [item.title, item.type, item.subtype, item.summary, ...(item.tags ?? [])]
      .join(' ')
      .toLowerCase();
    return terms.every((term) => description.includes(term));
  });
}

interface ArchiveFile {
  name: string;
  bytes: Uint8Array;
}
export type PreparedArchive = { files: ArchiveFile[]; total: number };
export type Preparation =
  | { archive: PreparedArchive }
  | { error: 'unavailable' | 'unsupported' | 'size' | 'failed' | 'changed'; title: string };

const formats = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['audio/wav', 'wav'],
]);

function materialize(preview: ArtifactPreview, remaining: number) {
  switch (preview.kind) {
    case 'unavailable':
      return 'unavailable' as const;
    case 'markdown':
    case 'text':
    case 'html': {
      if (preview.content.length > remaining) return 'size' as const;
      const bytes = strToU8(preview.content);
      if (bytes.length > remaining) return 'size' as const;
      // Arbitrary text and HTML stay inert, regardless of a suggested file extension.
      return { bytes, ext: preview.kind === 'markdown' ? 'md' : 'txt' };
    }
    case 'audio':
    case 'image': {
      const ext = formats.get(preview.mimeType);
      if (!ext || (preview.kind === 'audio') !== (ext === 'wav')) return 'unsupported' as const;
      const encoded = preview.base64;
      const length = encoded.length;
      if (length > Math.ceil(remaining / 3) * 4) return 'size' as const;
      const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
      if (!length || length % 4 || /[^A-Za-z0-9+/]/.test(encoded.slice(0, length - padding)))
        return 'failed' as const;
      const bytes = toByteArray(encoded);
      if (bytes.length > remaining) return 'size' as const;
      return { bytes, ext };
    }
    default:
      return 'unsupported' as const;
  }
}

// Never interpret a reported path or link as a file. Only the host can authorize a preview.
export async function prepareArchive(
  items: readonly ConversationArtifact[],
  preview: (id: string) => Promise<ArtifactPreview>,
  current: () => boolean,
): Promise<Preparation | null> {
  if (
    !items.length ||
    items.length > maxFiles ||
    new Set(items.map((item) => item.id)).size !== items.length
  )
    return { error: 'changed', title: '' };
  const files: ArchiveFile[] = [];
  let total = 0;
  for (const item of items) {
    if (!current()) return null;
    try {
      const data = await preview(item.id);
      if (!current()) return null;
      const file = materialize(data, maxBytes - total);
      if (typeof file === 'string') return { error: file, title: item.title };
      const stem =
        item.title
          .replace(/\.(?:txt|html?|md|jpe?g|png|gif|webp|wav)$/i, '')
          .replace(/[^a-zA-Z0-9\u3400-\u9fff_-]+/g, ' ')
          .trim()
          .slice(0, 64)
          .trim() || 'artifact';
      files.push({
        name: String(files.length + 1).padStart(2, '0') + '-' + stem + '.' + file.ext,
        bytes: file.bytes,
      });
      total += file.bytes.length;
    } catch {
      return current() ? { error: 'failed', title: item.title } : null;
    }
  }
  return { archive: { files, total } };
}

export function archiveBytes({ files }: PreparedArchive) {
  // Store the exact reviewed bytes without running a compression job on the UI thread.
  return zipSync(Object.fromEntries(files.map(({ name, bytes }) => [name, bytes])), { level: 0 });
}
