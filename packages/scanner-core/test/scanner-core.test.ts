import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import archiver from 'archiver';
import { describe, expect, it } from 'vitest';
import { detectTechStack } from '../src/stack-detector.js';
import { extractZipSafely, UnsafeArchiveError } from '../src/archive.js';

async function buildTestZip(zipPath: string, entries: Array<{ name: string; content: string }>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', () => resolve());
    archive.on('error', reject);
    archive.pipe(output);
    for (const entry of entries) {
      archive.append(entry.content, { name: entry.name });
    }
    archive.finalize();
  });
}

describe('@prooflayer/scanner-core', () => {
  it('extracts valid archives and detects Node/TypeScript/Next.js stack', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'pl-core-test-'));
    try {
      const zipPath = join(workDir, 'app.zip');
      const destDir = join(workDir, 'extracted');
      await buildTestZip(zipPath, [
        { name: 'package.json', content: JSON.stringify({ dependencies: { next: '15.0.0', react: '19.0.0' } }) },
        { name: 'src/app.ts', content: 'export const ok = true;' },
        { name: 'pnpm-lock.yaml', content: 'lockfileVersion: 9.0' },
      ]);

      const result = await extractZipSafely(zipPath, destDir);
      expect(result.extractedFiles).toBe(3);

      const pkg = await readFile(join(destDir, 'package.json'), 'utf8');
      expect(pkg).toContain('next');

      const stack = await detectTechStack(destDir);
      expect(stack.languages).toContain('TypeScript');
      expect(stack.frameworks).toContain('Next.js');
      expect(stack.hasLockfile).toBe(true);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('blocks zip-slip path traversal entries', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'pl-zipslip-'));
    try {
      const zipPath = join(workDir, 'evil.zip');
      const destDir = join(workDir, 'extracted');
      // Archiver normalizes "../" when creating entries, so author a benign
      // placeholder name of identical length and rewrite it in both the local
      // header and central directory to produce a genuine zip-slip archive.
      const placeholder = 'XXXXXXetc/passwd';
      const malicious = '../../etc/passwd';
      await buildTestZip(zipPath, [{ name: placeholder, content: 'root:x:0:0' }]);
      const raw = await readFile(zipPath);
      const patched = Buffer.from(raw.toString('latin1').replaceAll(placeholder, malicious), 'latin1');
      const fs = await import('node:fs/promises');
      await fs.writeFile(zipPath, patched);

      await expect(extractZipSafely(zipPath, destDir)).rejects.toThrow(UnsafeArchiveError);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});

