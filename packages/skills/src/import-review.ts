import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  hashLocalFile,
  listDirectories,
  listRegularFiles,
  localDirectoryHasEntries,
  localFileRevision,
  localFileSize,
  readOptionalTextFile,
} from '@hi-harness/fs';

const maxBytes = 1024 * 1024;

// Match the managed package limits. Never traverse links or offer a partial removal list.
export async function inspectPersonalFiles(
  root: string,
  name: string,
  files: readonly { path: string; text: string }[],
) {
  const directory = path.join(root, name);
  const exists = (await listDirectories(root)).includes(name);
  if (!exists && (await localFileRevision(directory)) !== null) return;
  const revisions: [string, string][] = [];
  const changes = {
    added: [] as string[],
    changed: [] as string[],
    removed: [] as string[],
    unchanged: [] as string[],
  };
  const incoming = new Map(files.map((item) => [item.path, item.text]));
  let previous: string | undefined;
  const pending = exists ? [''] : [];
  let count = 0;
  while (pending.length) {
    const suffix = pending.pop()!;
    const folder = path.join(directory, suffix);
    if (
      ++count > 512 ||
      (await localDirectoryHasEntries(folder, (item) => !item.isDirectory() && !item.isFile()))
    )
      return;
    for (const child of await listDirectories(folder)) pending.push(suffix + child + '/');
    for (const file of await listRegularFiles(folder)) {
      const relative = suffix + file;
      const full = path.join(folder, file);
      const revision = await localFileRevision(full);
      if (!revision || revisions.length >= 200) return;
      revisions.push([relative, revision]);
      const text = incoming.get(relative);
      if (text === undefined) {
        changes.removed.push(relative);
        continue;
      }
      incoming.delete(relative);
      const size = await localFileSize(full);
      if (relative === 'SKILL.md') {
        if (size === null || size > maxBytes) return;
        previous = (await readOptionalTextFile(full)) ?? undefined;
      }
      if (
        size === Buffer.byteLength(text) &&
        (await hashLocalFile(full, 'sha256', 'hex')) ===
          createHash('sha256').update(text).digest('hex')
      )
        changes.unchanged.push(relative);
      else changes.changed.push(relative);
    }
  }
  changes.added.push(...incoming.keys());
  return { exists, changes, revisions, previous };
}
