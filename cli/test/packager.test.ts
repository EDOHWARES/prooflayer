import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSensitiveOrExcluded, packageProjectArchive } from '../src/packager.js';

describe('@prooflayer/cli packager', () => {
  it('excludes .env, private keys, and .git by default', async () => {
    expect(isSensitiveOrExcluded('.env')).toBe(true);
    expect(isSensitiveOrExcluded('.env.production')).toBe(true);
    expect(isSensitiveOrExcluded('certs/server.pem')).toBe(true);
    expect(isSensitiveOrExcluded('keys/id_rsa')).toBe(true);
    expect(isSensitiveOrExcluded('src/index.ts')).toBe(false);

    const dir = await mkdtemp(join(tmpdir(), 'pl-cli-test-'));
    try {
      await writeFile(join(dir, '.env'), 'SECRET=123');
      await writeFile(join(dir, 'private.key'), 'KEY');
      await writeFile(join(dir, 'app.ts'), 'export const ok = true;');
      const pkg = await packageProjectArchive(dir);
      expect(pkg.fileCount).toBe(1);
      expect(pkg.excludedCount).toBe(2);
      await rm(pkg.zipPath, { force: true });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

