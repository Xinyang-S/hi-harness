import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const maximumPatchBytes = 24 * 1024;
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');

async function git(args: string[], limit = 128 * 1024) {
  try {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('HH_')),
    );
    const { stdout } = await execute(
      'git',
      ['--no-optional-locks', '--no-replace-objects', '-c', 'core.fsmonitor=false', ...args],
      {
        env: { ...env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' },
        encoding: 'buffer',
        timeout: 10000,
        maxBuffer: limit,
        windowsHide: true,
      },
    );
    return new TextDecoder('utf-8', { fatal: true }).decode(stdout);
  } catch {
    // Git diagnostics can contain local paths, remote names or partial file contents.
    throw new Error(
      'Cannot read a bounded UTF-8 Git comparison. Check the repository, base and patch size.',
    );
  }
}

export type Candidate = {
  workspace: string;
  base: string;
  head: string;
  clean: boolean;
};

async function snapshot(ref: string): Promise<Candidate> {
  const commit = async (name: string) => {
    const value = (
      await git(['rev-parse', '--verify', '--end-of-options', name + '^{commit}'])
    ).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value))
      throw new Error('Expected a full Git commit ID');
    return value;
  };
  const [root, base, head, status] = await Promise.all([
    git(['rev-parse', '--show-toplevel']),
    commit(ref),
    commit('HEAD'),
    git(['status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=none', '-z']),
  ]);
  return { workspace: digest(root.trimEnd()), base, head, clean: status.length === 0 };
}

// Every comparison reads the worktree a fixed number of times regardless of reviewer count.
// Only the two resolved objects supply patch content, never the index or the working files.
export async function candidate(ref: string) {
  if (!ref || ref.startsWith('-') || ref.length > 200 || !/^[A-Za-z0-9_./-]+$/.test(ref))
    throw new Error('Use a local branch, tag or commit for --base');
  const before = await snapshot(ref);
  const patch = await git(
    [
      'diff',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--no-relative',
      '--full-index',
      '--ignore-submodules=none',
      '--submodule=short',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      before.base,
      before.head,
      '--',
    ],
    maximumPatchBytes,
  );
  if (
    !patch ||
    /^(?:Binary files |GIT binary patch|(?:new file mode|deleted file mode|old mode|new mode) 160000|index [0-9a-f.]+ 160000$)/m.test(
      patch,
    ) ||
    patch.includes('\0')
  )
    throw new Error('Review requires a nonempty text patch without binary files or submodules');
  await checkSnapshot(before, ref);
  return { ...before, patch };
}

export async function checkSnapshot(expected: Candidate, ref: string) {
  const current = await snapshot(ref);
  if (
    current.workspace !== expected.workspace ||
    current.base !== expected.base ||
    current.head !== expected.head ||
    current.clean !== expected.clean
  )
    throw new Error('Review candidate changed. Repeat the comparison.');
}
