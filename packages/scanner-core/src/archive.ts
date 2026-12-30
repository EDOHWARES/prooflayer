import { createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { dirname, normalize, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

export interface ArchiveLimits {
  maxCompressedBytes: number;
  maxUncompressedBytes: number;
  maxFiles: number;
  maxDepth: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = {
  maxCompressedBytes: 50 * 1024 * 1024,
  maxUncompressedBytes: 200 * 1024 * 1024,
  maxFiles: 5000,
  maxDepth: 12,
};

export interface ArchiveExtractionResult {
  extractedFiles: number;
  totalUncompressedBytes: number;
  skippedEntries: string[];
}

export class UnsafeArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeArchiveError';
  }
}

export async function extractZipSafely(
  zipPath: string,
  destDir: string,
  limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS,
): Promise<ArchiveExtractionResult> {
  const zipStat = await stat(zipPath);
  if (zipStat.size > limits.maxCompressedBytes) {
    throw new UnsafeArchiveError(
      `Archive exceeds compressed size limit (${zipStat.size} > ${limits.maxCompressedBytes} bytes)`,
    );
  }

  const resolvedDest = resolve(destDir);
  await mkdir(resolvedDest, { recursive: true });

  return new Promise<ArchiveExtractionResult>((resolvePromise, rejectPromise) => {
    yauzl.open(zipPath, { lazyEntries: true, validateEntrySizes: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        rejectPromise(new UnsafeArchiveError(`Invalid ZIP archive: ${openErr?.message ?? 'unknown error'}`));
        return;
      }

      let extractedFiles = 0;
      let totalUncompressedBytes = 0;
      const skippedEntries: string[] = [];
      let settled = false;

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
          // ignore close errors
        }
        rejectPromise(err);
      };

      zipfile.on('error', (err) => fail(new UnsafeArchiveError(`Corrupt ZIP stream: ${err.message}`)));

      zipfile.on('entry', async (entry: yauzl.Entry) => {
        try {
          const rawName = entry.fileName;

          if (rawName.includes('\0') || rawName.startsWith('/') || rawName.startsWith('\\')) {
            throw new UnsafeArchiveError(`Blocked unsafe entry path: ${rawName}`);
          }

          const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (unixMode === 0o120000) {
            throw new UnsafeArchiveError(`Blocked symbolic link in archive: ${rawName}`);
          }

          const segments = rawName.replace(/\\/g, '/').split('/').filter(Boolean);
          if (segments.some((seg) => seg === '..' || seg === '.')) {
            throw new UnsafeArchiveError(`Blocked path traversal entry: ${rawName}`);
          }

          if (segments.length > limits.maxDepth) {
            throw new UnsafeArchiveError(`Archive exceeds maximum directory depth (${limits.maxDepth}): ${rawName}`);
          }

          // Skip directories
          if (rawName.endsWith('/')) {
            zipfile.readEntry();
            return;
          }

          // Skip bulky vendor directories safely without failing
          if (segments.includes('node_modules') || segments.includes('.git')) {
            skippedEntries.push(rawName);
            zipfile.readEntry();
            return;
          }

          extractedFiles += 1;
          if (extractedFiles > limits.maxFiles) {
            throw new UnsafeArchiveError(`Archive exceeds maximum file count (${limits.maxFiles})`);
          }

          totalUncompressedBytes += entry.uncompressedSize;
          if (totalUncompressedBytes > limits.maxUncompressedBytes) {
            throw new UnsafeArchiveError(
              `Archive exceeds maximum uncompressed size (${limits.maxUncompressedBytes} bytes)`,
            );
          }

          const targetPath = resolve(resolvedDest, normalize(rawName));
          if (!targetPath.startsWith(resolvedDest + sep)) {
            throw new UnsafeArchiveError(`Archive path escapes destination directory: ${rawName}`);
          }

          await mkdir(dirname(targetPath), { recursive: true });

          zipfile.openReadStream(entry, async (streamErr, readStream) => {
            if (streamErr || !readStream) {
              fail(new UnsafeArchiveError(`Failed to read ZIP entry ${rawName}: ${streamErr?.message}`));
              return;
            }
            let entryBytes = 0;
            readStream.on('data', (chunk: Buffer) => {
              entryBytes += chunk.length;
              if (entryBytes > limits.maxUncompressedBytes) {
                readStream.destroy(new UnsafeArchiveError('ZIP bomb protection triggered during decompression'));
              }
            });

            try {
              await pipeline(readStream, createWriteStream(targetPath, { mode: 0o600 }));
              zipfile.readEntry();
            } catch (pipeErr) {
              fail(pipeErr instanceof Error ? pipeErr : new UnsafeArchiveError(String(pipeErr)));
            }
          });
        } catch (err) {
          fail(err instanceof Error ? err : new UnsafeArchiveError(String(err)));
        }
      });

      zipfile.on('end', () => {
        if (!settled) {
          settled = true;
          resolvePromise({ extractedFiles, totalUncompressedBytes, skippedEntries });
        }
      });

      zipfile.readEntry();
    });
  });
}

