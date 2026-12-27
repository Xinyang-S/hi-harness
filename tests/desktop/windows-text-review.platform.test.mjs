import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test(
  'Windows text review keeps pasted data local until explicit submission and binds retries to the original message',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'hh-review-text-'));
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
    for (const source of ['TextReviewWindow.cs', 'PetChat.cs']) {
      await copyFile(
        join('apps/desktop/native-windows/HH.Desktop.Windows', source),
        join(root, source),
      );
    }
    await copyFile('tests/desktop/windows-text-review.cs', join(root, 'Program.cs'));
    const project = join(root, 'Review.csproj');
    await writeFile(
      project,
      `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0-windows</TargetFramework>
    <UseWPF>true</UseWPF>
    <OutputType>Exe</OutputType>
    <Nullable>enable</Nullable>
  </PropertyGroup>
</Project>`,
    );
    await promisify(execFile)('dotnet', ['run', '--project', project], {
      signal: t.signal,
      windowsHide: true,
    });
  },
);
