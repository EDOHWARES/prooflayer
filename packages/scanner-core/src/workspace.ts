import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface IsolatedWorkspace {
  rootDir: string;
  sourceDir: string;
  cleanup: () => Promise<void>;
}

export async function createIsolatedWorkspace(prefix = 'prooflayer-scan-'): Promise<IsolatedWorkspace> {
  const rootDir = await mkdtemp(join(tmpdir(), prefix));
  const sourceDir = join(rootDir, 'source');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(sourceDir, { recursive: true, mode: 0o700 });

  return {
    rootDir,
    sourceDir,
    cleanup: async () => {
      await rm(rootDir, { recursive: true, force: true });
    },
  };
}

