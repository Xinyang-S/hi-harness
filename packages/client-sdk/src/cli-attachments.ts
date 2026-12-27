import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  CHAT_ATTACHMENT_ID_PATTERN,
  CHAT_ATTACHMENT_MAX_BYTES,
  CHAT_ATTACHMENT_MAX_PER_MESSAGE,
  type ChatAttachmentView,
} from '@hi-harness/contracts';
import { readLocalFileChunks } from '@hi-harness/fs';
import type { GatewayClient } from './client.js';

export const uploadUsage = 'hh chat upload [--check] FILE...';

export function attachmentIds(values: string[] | undefined) {
  if (!values) return undefined;
  if (
    values.length > CHAT_ATTACHMENT_MAX_PER_MESSAGE ||
    values.some((value) => !CHAT_ATTACHMENT_ID_PATTERN.test(value)) ||
    new Set(values.map((id) => id.toLowerCase())).size !== values.length
  )
    throw new Error('Expected up to eight unique attachment IDs returned by hh chat upload');
  return values;
}

async function readFileForUpload(path: string, index: number) {
  const chunks: Uint8Array[] = [];
  let sizeBytes = 0;
  const name = basename(path);
  const file = 'Attachment ' + (index + 1);
  if (!name.trim() || /[/\\\u0000-\u001f\u007f]/.test(name))
    throw new Error(file + ' needs a plain filename');
  try {
    for await (const chunk of readLocalFileChunks(path)) {
      sizeBytes += chunk.byteLength;
      if (sizeBytes > CHAT_ATTACHMENT_MAX_BYTES) break;
      chunks.push(chunk);
    }
  } catch {
    throw new Error(file + ' must be a readable regular file, not a link');
  }
  if (!sizeBytes || sizeBytes > CHAT_ATTACHMENT_MAX_BYTES)
    throw new Error(file + ' must be between 1 byte and 20 MiB');
  return { name, bytes: Buffer.concat(chunks, sizeBytes) };
}

export async function uploadFiles(
  args: string[],
  connect: () => Pick<GatewayClient, 'uploadChatAttachment'>,
) {
  const { values, positionals } = parseArgs({
    args,
    options: { check: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (
    !positionals.length ||
    positionals.length > CHAT_ATTACHMENT_MAX_PER_MESSAGE ||
    positionals.some((path) => !path)
  )
    throw new Error('Usage: ' + uploadUsage + ' (one to eight files)');
  const paths = positionals.map((path) => resolve(path));
  if (
    new Set(paths.map((path) => (process.platform === 'win32' ? path.toLowerCase() : path)))
      .size !== paths.length
  )
    throw new Error('Each attachment path can appear only once');
  // Freeze the bounded selection before starting any upload. No file is reopened after review.
  const files = [];
  for (const path of paths) files.push(await readFileForUpload(path, files.length));
  const preview = files.map(({ name, bytes }) => ({ name, sizeBytes: bytes.byteLength }));
  if (values.check) return { status: 'checked', files: preview };
  const gateway = connect();
  const uploaded: ChatAttachmentView[] = [];
  for (const file of files) {
    try {
      uploaded.push(await gateway.uploadChatAttachment(file.name, file.bytes));
    } catch {
      // Preserve the successful IDs. A lost response can still mean that bytes reached the host.
      return {
        status: 'upload_unconfirmed',
        uploaded,
        unconfirmed: preview[uploaded.length],
        notAttempted: preview.slice(uploaded.length + 1),
      };
    }
  }
  return { status: 'uploaded', uploaded };
}
