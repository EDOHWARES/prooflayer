import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import archiver from 'archiver';
import { describe, expect, it } from 'vitest';
import { detectTechStack } from '../src/stack-detector.js';
import { describeScanFailure } from '../src/scan-failure.js';
import {
  DEFAULT_ARCHIVE_LIMITS,
  extractZipSafely,
  parseUploadArtifactKey,
  UnsafeArchiveError,
  validateZipBuffer,
} from '../src/archive.js';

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

  it('unwraps nested GitHub/macOS wrapper folders and ignores vendor/metadata entries', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'pl-nested-zip-'));
    try {
      const zipPath = join(workDir, 'repo.zip');
      const destDir = join(workDir, 'extracted');
      await buildTestZip(zipPath, [
        { name: '__MACOSX/._package.json', content: 'metadata' },
        { name: 'owner-repo/package.json', content: JSON.stringify({ dependencies: { express: '4.0.0' } }) },
        { name: 'owner-repo/.DS_Store', content: 'metadata' },
        { name: 'owner-repo/node_modules/evil/index.js', content: 'ignored' },
        { name: 'owner-repo/.git/config', content: 'ignored' },
        { name: 'owner-repo/src/index.js', content: 'console.log("hello");' },
      ]);

      const validation = await validateZipBuffer(await readFile(zipPath));
      expect(validation.extractedFiles).toBe(2);
      expect(validation.skippedEntries).toHaveLength(4);

      const result = await extractZipSafely(zipPath, destDir);
      expect(result.unwrappedRoots).toEqual(['owner-repo']);
      expect(result.extractedFiles).toBe(2);

      expect(await readFile(join(destDir, 'package.json'), 'utf8')).toContain('express');
      expect(await readFile(join(destDir, 'src/index.js'), 'utf8')).toContain('hello');
      expect(await readdir(destDir)).not.toContain('__MACOSX');
      expect(await readdir(destDir)).not.toContain('owner-repo');

      const stack = await detectTechStack(destDir);
      expect(stack.frameworks).toContain('Express');
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('blocks symlink entries, zip bombs, empty archives and excessive depth at validation time', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'pl-unsafe-zip-'));
    try {
      const symlinkZip = join(workDir, 'symlink.zip');
      await new Promise<void>((resolve, reject) => {
        const output = createWriteStream(symlinkZip);
        const archive = archiver('zip');
        output.on('close', () => resolve());
        archive.on('error', reject);
        archive.pipe(output);
        archive.symlink('link', '/etc/passwd');
        archive.append('console.log(1);', { name: 'index.js' });
        void archive.finalize();
      });
      await expect(validateZipBuffer(await readFile(symlinkZip))).rejects.toThrow(/symbolic link/);
      await expect(extractZipSafely(symlinkZip, join(workDir, 'out'))).rejects.toThrow(/symbolic link/);

      const bombZip = join(workDir, 'bomb.zip');
      await buildTestZip(bombZip, [{ name: 'big.txt', content: 'A'.repeat(2000) }]);
      const tightLimits = { ...DEFAULT_ARCHIVE_LIMITS, maxUncompressedBytes: 500 };
      await expect(validateZipBuffer(await readFile(bombZip), tightLimits)).rejects.toThrow(UnsafeArchiveError);
      await expect(
        extractZipSafely(bombZip, join(workDir, 'out-bomb'), tightLimits),
      ).rejects.toThrow(UnsafeArchiveError);

      const deepZip = join(workDir, 'deep.zip');
      await buildTestZip(deepZip, [{ name: 'a/b/c/d/e/f/index.js', content: 'ok' }]);
      await expect(
        validateZipBuffer(await readFile(deepZip), { ...DEFAULT_ARCHIVE_LIMITS, maxDepth: 3 }),
      ).rejects.toThrow(/directory depth/);

      const emptyZip = join(workDir, 'empty.zip');
      await buildTestZip(emptyZip, []);
      await expect(validateZipBuffer(await readFile(emptyZip))).rejects.toThrow(/no extractable source files/);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('detects multiple languages and frameworks from extensions and manifests', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'pl-stack-'));
    try {
      const zipPath = join(workDir, 'polyglot.zip');
      const destDir = join(workDir, 'extracted');
      await buildTestZip(zipPath, [
        { name: 'package.json', content: JSON.stringify({ dependencies: { next: '15.0.0', react: '19.0.0', prisma: '6.0.0' }, devDependencies: { typescript: '5.7.0', tailwindcss: '3.4.0' }, packageManager: 'pnpm@9.1.4' }) },
        { name: 'pnpm-lock.yaml', content: 'lockfileVersion: 9.0' },
        { name: 'src/app.tsx', content: 'export default function App() { return null; }' },
        { name: 'api/requirements.txt', content: 'django==5.0\npsycopg2-binary==2.9\n' },
        { name: 'api/manage.py', content: 'print("django")' },
        { name: 'go/go.mod', content: 'module example.com/app\nrequire github.com/gin-gonic/gin v1.9.1\n' },
        { name: 'go/server.go', content: 'package main' },
        { name: 'java/pom.xml', content: '<project><dependencies><dependency><artifactId>spring-boot-starter-web</artifactId></dependency></dependencies></project>' },
        { name: 'java/Main.java', content: 'class Main {}' },
        { name: 'php/composer.json', content: '{"require":{"laravel/framework":"^11.0"}}' },
        { name: 'php/index.php', content: '<?php' },
        { name: 'ruby/Gemfile', content: "gem 'rails', '~> 7.1'\n" },
        { name: 'ruby/app.rb', content: 'puts 1' },
        { name: 'dotnet/App.csproj', content: '<Project><ItemGroup><PackageReference Include="Microsoft.AspNetCore.App" /></ItemGroup></Project>' },
        { name: 'dotnet/Program.cs', content: 'class Program {}' },
        { name: 'mobile/pubspec.yaml', content: 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n' },
        { name: 'mobile/main.dart', content: 'void main() {}' },
        { name: 'node_modules/huge/fake.js', content: 'ignored' },
        { name: 'Dockerfile', content: 'FROM node:22-alpine' },
        { name: '.github/workflows/ci.yml', content: 'name: CI' },
      ]);
      await extractZipSafely(zipPath, destDir);

      const stack = await detectTechStack(destDir);
      expect(stack.languages).toEqual(
        expect.arrayContaining([
          'TypeScript',
          'Python',
          'Go',
          'Java',
          'PHP',
          'Ruby',
          'C#',
          'Dart',
        ]),
      );
      expect(stack.frameworks).toEqual(
        expect.arrayContaining([
          'Next.js',
          'React',
          'Prisma',
          'Tailwind CSS',
          'Django',
          'Gin',
          'Spring Boot',
          'Laravel',
          'Ruby on Rails',
          'ASP.NET Core',
          'Flutter',
        ]),
      );
      expect(stack.packageManagers).toEqual(expect.arrayContaining(['pnpm', 'pip', 'Composer', 'Bundler', 'Maven', 'NuGet', 'pub']));
      expect(stack.infrastructure).toEqual(expect.arrayContaining(['Docker', 'GitHub Actions']));
      expect(stack.hasLockfile).toBe(true);
      expect(stack.fileCount).toBeGreaterThan(0);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('classifies network and GitHub scan failures with actionable guidance', () => {
    const network = describeScanFailure('Git command timed out after 60000ms', 'PREPARING');
    expect(network.category).toBe('network');
    expect(network.retryable).toBe(true);
    expect(network.headline).toContain('Connection');
    expect(network.reason).toContain('fetch or prepare');
    expect(network.reason).toContain('Git command timed out');
    expect(network.hint).toMatch(/retry/i);

    const github = describeScanFailure('GitHub installation was revoked', 'PREPARING');
    expect(github.category).toBe('github');
    expect(github.hint).toMatch(/GitHub App/i);

    const missingBranch = describeScanFailure(
      "Git exited with code 128: fatal: Remote branch main not found in upstream origin",
      'PREPARING',
    );
    expect(missingBranch.category).toBe('github');
    expect(missingBranch.hint).toMatch(/branch/i);
  });

  it('only accepts server-generated upload artifact keys', () => {
    expect(parseUploadArtifactKey('uploads/org_123/1767240000000-abcdef123456.zip')).toEqual({
      organizationId: 'org_123',
    });
    expect(parseUploadArtifactKey('uploads/org_123/../../../etc/passwd')).toBeNull();
    expect(parseUploadArtifactKey('uploads/org-1/test.zip')).toBeNull();
    expect(parseUploadArtifactKey('uploads/org_123/1767240000000-abcdef123456.zip/../secret')).toBeNull();
  });
});

