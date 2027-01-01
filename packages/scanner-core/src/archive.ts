import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises';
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
  unwrappedRoots: string[];
}

export class UnsafeArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeArchiveError';
  }
}

function boundedLimit(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(Math.floor(parsed), fallback);
}

/**
 * Shared by API and worker so an invalid/oversized environment variable can never
 * silently disable zip-bomb protections or create a mismatch between upload and scan.
 */
export function resolveArchiveLimits(env: NodeJS.ProcessEnv = process.env): ArchiveLimits {
  return {
    maxCompressedBytes: boundedLimit(
      env.MAX_UPLOAD_SIZE_MB && String(Number(env.MAX_UPLOAD_SIZE_MB) * 1024 * 1024),
      DEFAULT_ARCHIVE_LIMITS.maxCompressedBytes,
    ),
    maxUncompressedBytes: boundedLimit(
      env.MAX_ARCHIVE_UNCOMPRESSED_MB && String(Number(env.MAX_ARCHIVE_UNCOMPRESSED_MB) * 1024 * 1024),
      DEFAULT_ARCHIVE_LIMITS.maxUncompressedBytes,
    ),
    maxFiles: boundedLimit(env.MAX_ARCHIVE_FILES, DEFAULT_ARCHIVE_LIMITS.maxFiles),
    maxDepth: boundedLimit(env.MAX_ARCHIVE_DEPTH, DEFAULT_ARCHIVE_LIMITS.maxDepth),
  };
}

const IGNORED_DIR_SEGMENTS = new Set(['node_modules', '.git', '__MACOSX']);
const IGNORED_FILE_NAMES = new Set(['.DS_Store']);

/**
 * Upload artifact keys are always generated server-side as
 * uploads/<organizationId>/<timestamp-ms>-<12-hex-chars>.zip.
 * Validating the exact shape prevents cross-tenant reads and local path traversal.
 */
export function parseUploadArtifactKey(key: string): { organizationId: string } | null {
  if (!key || key.length > 512 || key.includes('\\') || key.includes('..')) return null;
  const match = /^uploads\/([A-Za-z0-9_-]+)\/(\d{10,16})-([0-9a-f]{12})\.zip$/.exec(key);
  return match ? { organizationId: match[1]! } : null;
}

function validatedEntrySegments(rawName: string): string[] {
  const normalized = rawName.replace(/\\/g, '/');
  if (
    rawName.includes('\0') ||
    normalized.startsWith('/') ||
    normalized.startsWith('\\\\') ||
    /^[A-Za-z]:/.test(normalized)
  ) {
    throw new UnsafeArchiveError(`Blocked unsafe entry path: ${rawName}`);
  }

  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '..' || seg === '.')) {
    throw new UnsafeArchiveError(`Blocked path traversal entry: ${rawName}`);
  }
  if (normalized.length > 1024 || segments.some((seg) => seg.length > 255)) {
    throw new UnsafeArchiveError(`Blocked excessively long archive path: ${rawName.slice(0, 120)}`);
  }
  return segments;
}

interface ValidatedEntry {
  segments: string[];
  isDirectory: boolean;
  skip: boolean;
}

function validateEntryMetadata(entry: yauzl.Entry, limits: ArchiveLimits): ValidatedEntry {
  const segments = validatedEntrySegments(entry.fileName);
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  // Only regular files, directories, or "mode unspecified" (Windows-created) entries
  // may be processed. Never allow symlinks, FIFOs, sockets, or device nodes.
  if (unixMode !== 0 && unixMode !== 0o040000 && unixMode !== 0o100000) {
    throw new UnsafeArchiveError(`Blocked special/symbolic link entry in archive: ${entry.fileName}`);
  }

  const normalized = entry.fileName.replace(/\\/g, '/');
  const isDirectory =
    normalized.endsWith('/') || ((entry.externalFileAttributes & 0x10) !== 0 && entry.uncompressedSize === 0);
  const skip =
    segments.some((seg) => IGNORED_DIR_SEGMENTS.has(seg)) ||
    (segments.length > 0 && IGNORED_FILE_NAMES.has(segments[segments.length - 1]!));

  // Vendor/git entries are never written to disk, so their nesting must not fail
  // otherwise valid archives.
  if (!skip && segments.length > limits.maxDepth) {
    throw new UnsafeArchiveError(`Archive exceeds maximum directory depth (${limits.maxDepth}): ${entry.fileName}`);
  }
  return { segments, isDirectory, skip };
}

function assertArchiveTotals(
  state: { extractedFiles: number; totalUncompressedBytes: number },
  entry: yauzl.Entry,
  limits: ArchiveLimits,
): void {
  state.extractedFiles += 1;
  if (state.extractedFiles > limits.maxFiles) {
    throw new UnsafeArchiveError(`Archive exceeds maximum file count (${limits.maxFiles})`);
  }
  state.totalUncompressedBytes += entry.uncompressedSize;
  if (state.totalUncompressedBytes > limits.maxUncompressedBytes) {
    throw new UnsafeArchiveError(
      `Archive exceeds maximum uncompressed size (${limits.maxUncompressedBytes} bytes)`,
    );
  }
}

function assertNoExtractableFiles(state: { extractedFiles: number }): void {
  if (state.extractedFiles === 0) {
    throw new UnsafeArchiveError('Archive contains no extractable source files');
  }
}

/**
 * Validates ZIP structure, entry metadata, and streamed decompression size without writing
 * anything to disk. Used at upload time so hostile archives are rejected before storage.
 */
export async function validateZipBuffer(
  buffer: Buffer,
  limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS,
): Promise<ArchiveExtractionResult> {
  if (buffer.length === 0 || buffer.length > limits.maxCompressedBytes) {
    throw new UnsafeArchiveError(
      `Archive exceeds compressed size limit (${buffer.length} > ${limits.maxCompressedBytes} bytes)`,
    );
  }

  return new Promise<ArchiveExtractionResult>((resolvePromise, rejectPromise) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        rejectPromise(new UnsafeArchiveError(`Invalid ZIP archive: ${openErr?.message ?? 'unknown error'}`));
        return;
      }

      const state = { extractedFiles: 0, totalUncompressedBytes: 0 };
      const skippedEntries: string[] = [];
      let actualUncompressedBytes = 0;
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

      zipfile.on('entry', (entry: yauzl.Entry) => {
        try {
          const { isDirectory, skip } = validateEntryMetadata(entry, limits);
          if (isDirectory) {
            zipfile.readEntry();
            return;
          }
          if (skip) {
            skippedEntries.push(entry.fileName);
            zipfile.readEntry();
            return;
          }

          assertArchiveTotals(state, entry, limits);

          zipfile.openReadStream(entry, (streamErr, readStream) => {
            if (streamErr || !readStream) {
              fail(new UnsafeArchiveError(`Failed to read ZIP entry ${entry.fileName}: ${streamErr?.message}`));
              return;
            }
            let entryBytes = 0;
            readStream.on('data', (chunk: Buffer) => {
              entryBytes += chunk.length;
              actualUncompressedBytes += chunk.length;
              if (
                entryBytes > entry.uncompressedSize ||
                actualUncompressedBytes > limits.maxUncompressedBytes
              ) {
                readStream.destroy(new UnsafeArchiveError('ZIP bomb protection triggered during decompression'));
              }
            });
            readStream.on('error', (err) => fail(err));
            readStream.on('end', () => zipfile.readEntry());
          });
        } catch (err) {
          fail(err instanceof Error ? err : new UnsafeArchiveError(String(err)));
        }
      });

      zipfile.on('end', () => {
        if (settled) return;
        try {
          assertNoExtractableFiles(state);
          settled = true;
          resolvePromise({
            extractedFiles: state.extractedFiles,
            totalUncompressedBytes: actualUncompressedBytes,
            skippedEntries,
            unwrappedRoots: [],
          });
        } catch (err) {
          fail(err instanceof Error ? err : new UnsafeArchiveError(String(err)));
        }
      });

      zipfile.readEntry();
    });
  });
}

/**
 * Common macOS/GitHub ZIP archives wrap the whole codebase in a single top folder
 * (e.g. "my-app/"). Unwrap those wrappers so the scan root matches a cloned repo.
 */
export async function unwrapSingleRootArchiveDirectory(
  destDir: string,
  maxLevels = 3,
): Promise<string[]> {
  const unwrapped: string[] = [];
  const ignored = new Set([...IGNORED_DIR_SEGMENTS, ...IGNORED_FILE_NAMES]);

  for (let level = 0; level < maxLevels; level += 1) {
    const topEntries = (await readdir(destDir, { withFileTypes: true })).filter(
      (entry) => !ignored.has(entry.name),
    );
    if (topEntries.length !== 1 || !topEntries[0]!.isDirectory()) break;

    const wrapperName = topEntries[0]!.name;
    const wrapperPath = resolve(destDir, wrapperName);
    if (!wrapperPath.startsWith(resolve(destDir) + sep)) break;

    const children = await readdir(wrapperPath, { withFileTypes: true });
    if (children.length === 0) break;

    const existingNames = new Set(
      (await readdir(destDir)).filter((name) => name !== wrapperName),
    );
    if (children.some((child) => existingNames.has(child.name))) break;

    for (const child of children) {
      await rename(resolve(wrapperPath, child.name), resolve(destDir, child.name));
    }
    await rmdir(wrapperPath);
    unwrapped.push(wrapperName);
  }

  // macOS archive metadata is never useful source code.
  await rm(resolve(destDir, '__MACOSX'), { recursive: true, force: true });
  return unwrapped;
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

  const stats = await new Promise<Omit<ArchiveExtractionResult, 'unwrappedRoots'>>(
    (resolvePromise, rejectPromise) => {
      yauzl.open(zipPath, { lazyEntries: true, validateEntrySizes: true }, (openErr, zipfile) => {
        if (openErr || !zipfile) {
          rejectPromise(new UnsafeArchiveError(`Invalid ZIP archive: ${openErr?.message ?? 'unknown error'}`));
          return;
        }

        const state = { extractedFiles: 0, totalUncompressedBytes: 0 };
        const skippedEntries: string[] = [];
        let actualUncompressedBytes = 0;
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
            const { segments, isDirectory, skip } = validateEntryMetadata(entry, limits);
            if (isDirectory) {
              zipfile.readEntry();
              return;
            }
            if (skip) {
              skippedEntries.push(entry.fileName);
              zipfile.readEntry();
              return;
            }

            assertArchiveTotals(state, entry, limits);

            const targetPath = resolve(resolvedDest, normalize(entry.fileName.replace(/\\/g, '/')));
            if (!targetPath.startsWith(resolvedDest + sep)) {
              throw new UnsafeArchiveError(`Archive path escapes destination directory: ${entry.fileName}`);
            }

            await mkdir(dirname(targetPath), { recursive: true });

            zipfile.openReadStream(entry, async (streamErr, readStream) => {
              if (streamErr || !readStream) {
                fail(new UnsafeArchiveError(`Failed to read ZIP entry ${entry.fileName}: ${streamErr?.message}`));
                return;
              }
              let entryBytes = 0;
              readStream.on('data', (chunk: Buffer) => {
                entryBytes += chunk.length;
                actualUncompressedBytes += chunk.length;
                if (
                  entryBytes > entry.uncompressedSize ||
                  actualUncompressedBytes > limits.maxUncompressedBytes
                ) {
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
          if (settled) return;
          try {
            assertNoExtractableFiles(state);
            settled = true;
            resolvePromise({
              extractedFiles: state.extractedFiles,
              totalUncompressedBytes: actualUncompressedBytes,
              skippedEntries,
            });
          } catch (err) {
            fail(err instanceof Error ? err : new UnsafeArchiveError(String(err)));
          }
        });

        zipfile.readEntry();
      });
    },
  );

  const unwrappedRoots = await unwrapSingleRootArchiveDirectory(resolvedDest);
  return { ...stats, unwrappedRoots };
}
