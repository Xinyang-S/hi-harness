import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { petZipMaxBytes, type PetCatalogItem } from '@hi-harness/contracts';
import { createPrivateFile, readLocalFileChunks } from '@hi-harness/fs';
import type { GatewayClientOptions } from './client.js';

export async function readPetZip(file: string) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of readLocalFileChunks(resolve(file))) {
      size += chunk.length;
      if (size > petZipMaxBytes) break;
      chunks.push(chunk);
    }
  } catch {
    throw new Error('Select a readable regular ZIP file without a symbolic link');
  }
  if (!size || size > petZipMaxBytes) throw new Error('Pet ZIP must be between 1 byte and 20 MiB');
  const bytes = Buffer.concat(chunks, size);
  if (bytes.length < 4 || bytes.readUInt32LE() !== 0x04034b50)
    throw new Error('Expected a Pet ZIP file');
  return bytes;
}

export function sha256(bytes: Uint8Array | string) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function bounded(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing archive response');
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Pet archive response exceeds the size limit');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks, size);
}

export class ArchiveRejected extends Error {}

export function petTransfer(options: GatewayClientOptions) {
  const origin = new URL(options.baseUrl).origin;
  async function post(path: string, body: Buffer<ArrayBuffer> | string, expected?: string) {
    const response = await fetch(origin + '/v1/pets/archive/' + path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
      headers: {
        Authorization: 'Bearer ' + options.token,
        ...(options.agentId ? { 'X-Agent-Id': options.agentId } : {}),
        'content-type': typeof body === 'string' ? 'application/json' : 'application/zip',
        ...(expected ? { 'x-hh-pet-expected-digest': expected } : {}),
      },
      body,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 409)
        throw new ArchiveRejected('Pet changed. Inspect the current package before trying again.');
      if (response.status >= 400 && response.status < 500)
        throw new ArchiveRejected('Pet archive request rejected (HTTP ' + response.status + ')');
      throw new Error('Pet archive request failed (HTTP ' + response.status + ')');
    }
    return response;
  }
  return {
    async inspect(bytes: Buffer<ArrayBuffer>): Promise<PetCatalogItem> {
      const response = await post('inspect', bytes);
      // The existing multipart preview also contains the bounded animation assets.
      const body = await bounded(response, petZipMaxBytes + 1024 * 1024);
      const form = await new Response(body, { headers: response.headers }).formData();
      const item = form.get('item');
      if (typeof item !== 'string') throw new Error('Missing Pet preview');
      return JSON.parse(item) as PetCatalogItem;
    },
    async install(bytes: Buffer<ArrayBuffer>, expected: string): Promise<PetCatalogItem> {
      const response = await post('import', bytes, expected);
      return JSON.parse((await bounded(response, 1024 * 1024)).toString('utf8')) as PetCatalogItem;
    },
    async save(item: PetCatalogItem, output: string) {
      const response = await post(
        encodeURIComponent(item.id) + '/export',
        JSON.stringify({ contentDigest: item.contentDigest }),
      );
      if (response.headers.get('content-type')?.split(';')[0] !== 'application/zip') {
        await response.body?.cancel().catch(() => {});
        throw new Error('Expected a Pet ZIP response');
      }
      const bytes = await bounded(response, petZipMaxBytes);
      if (bytes.length < 4 || bytes.readUInt32LE() !== 0x04034b50)
        throw new Error('Invalid Pet ZIP response');
      const file = await createPrivateFile(resolve(output)).catch(() => {
        throw new Error(
          'Choose a new ZIP path in an existing directory. Existing files are never replaced.',
        );
      });
      try {
        await file.writeFile(bytes);
      } catch {
        throw new Error('Could not finish writing the ZIP. The new file may be incomplete.');
      } finally {
        await file.close();
      }
      return { bytes: bytes.length, sha256: sha256(bytes) };
    },
  };
}
