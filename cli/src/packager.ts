import { createWriteStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import archiver from 'archiver';

export const DEFAULT_SENSITIVE_EXCLUDES = [
  '.git',
  'node_modules',
  '.next',
  'dist',
  '.turbo',
  'coverage',
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.prooflayer-tmp',
];

export function isSensitiveOrExcluded(relPath: string, customExcludes: string[] = []): boolean {
  const normalized = relPath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  const baseName = segments[segments.length - 1] ?? '';

  for (const seg of segments) {
    if (DEFAULT_SENSITIVE_EXCLUDES.includes(seg)) return true;
  }

  if (baseName.startsWith('.env.') || baseName === '.env') return true;
  if (/\.(pem|key|p12|pfx|jks|keystore)$/i.test(baseName)) return true;
  if (/^id_(?:rsa|ed25519|ecdsa)/i.test(baseName)) return true;

  for (const rule of customExcludes) {
    const clean = rule.trim().replace(/\/+$/, '');
    if (!clean || clean.startsWith('#')) continue;
    if (normalized === clean || normalized.startsWith(`${clean}/`) || baseName === clean) {
      return true;
    }
  }
  return false;
}

export async function loadIgnoreRules(rootDir: string): Promise<string[]> {
  try {
    const raw = await readFile(join(rootDir, '.prooflayerignore'), 'utf8');
    return raw
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'));
  } catch {
    return [];
  }
}

export async function packageProjectArchive(
  rootDir: string,
  extraExcludes: string[] = [],
): Promise<{ zipPath: string; fileCount: number; excludedCount: number }> {
  const ignoreRules = [...(await loadIgnoreRules(rootDir)), ...extraExcludes];
  const files: string[] = [];
  let excludedCount = 0;

  async function walk(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const rel = relative(rootDir, fullPath).replace(/\\/g, '/');
      if (isSensitiveOrExcluded(rel, ignoreRules)) {
        excludedCount += 1;
        continue;
      }
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        files.push(rel);
      }
    }
  }

  await walk(rootDir);

  const zipPath = join(tmpdir(), `prooflayer-cli-${Date.now()}.zip`);
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    output.on('close', () => resolve());
    archive.on('error', reject);
    archive.pipe(output);

    for (const rel of files) {
      archive.file(join(rootDir, rel), { name: rel });
    }
    archive.finalize();
  });

  return { zipPath, fileCount: files.length, excludedCount };
}

