import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { archiveBytes, type PreparedArchive } from './artifact-shelf';

export async function shareArchive(
  archive: PreparedArchive,
  title: string,
  current: () => boolean,
) {
  if (!current()) return;
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing unavailable');
  if (!current()) return;
  const file = new File(
    Paths.cache,
    'artifacts-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.zip',
  );
  // Never overwrite or remove a cache entry we did not create.
  file.create({ overwrite: false });
  try {
    file.write(archiveBytes(archive));
    if (current())
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/zip',
        UTI: 'public.zip-archive',
        dialogTitle: title,
      });
  } finally {
    if (file.exists) file.delete();
  }
}
