import { access, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface DetectedTechStack {
  languages: string[];
  frameworks: string[];
  packageManagers: string[];
  infrastructure: string[];
  hasLockfile: boolean;
  fileCount: number;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export async function detectTechStack(rootDir: string): Promise<DetectedTechStack> {
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const packageManagers = new Set<string>();
  const infrastructure = new Set<string>();
  let hasLockfile = false;
  let fileCount = 0;

  async function walk(dir: string, depth: number) {
    if (depth > 5) return;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.next' || entry.name === 'dist') {
        continue;
      }
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.github') infrastructure.add('GitHub Actions');
        await walk(fullPath, depth + 1);
      } else {
        fileCount += 1;
        if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) languages.add('TypeScript');
        if (entry.name.endsWith('.js') || entry.name.endsWith('.jsx') || entry.name.endsWith('.mjs')) {
          languages.add('JavaScript');
        }
        if (entry.name.endsWith('.py')) languages.add('Python');
        if (entry.name.endsWith('.go')) languages.add('Go');
        if (entry.name === 'Dockerfile' || entry.name.startsWith('Dockerfile.')) infrastructure.add('Docker');
        if (entry.name === 'docker-compose.yml' || entry.name === 'docker-compose.yaml') {
          infrastructure.add('Docker Compose');
        }
        if (entry.name.endsWith('.tf')) infrastructure.add('Terraform');
        if (entry.name === 'pnpm-lock.yaml') {
          packageManagers.add('pnpm');
          hasLockfile = true;
        }
        if (entry.name === 'package-lock.json') {
          packageManagers.add('npm');
          hasLockfile = true;
        }
        if (entry.name === 'yarn.lock') {
          packageManagers.add('yarn');
          hasLockfile = true;
        }
      }
    }
  }

  await walk(rootDir, 0);

  const pkgPath = join(rootDir, 'package.json');
  if (await exists(pkgPath)) {
    try {
      const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (allDeps['next']) frameworks.add('Next.js');
      if (allDeps['react']) frameworks.add('React');
      if (allDeps['express']) frameworks.add('Express');
      if (allDeps['@nestjs/core']) frameworks.add('NestJS');
      if (allDeps['fastify']) frameworks.add('Fastify');
      if (allDeps['prisma'] || allDeps['@prisma/client']) frameworks.add('Prisma');
      if (allDeps['typescript']) languages.add('TypeScript');
      if (!languages.has('TypeScript')) languages.add('JavaScript');
    } catch {
      // ignore malformed package.json during passive stack detection
    }
  }

  return {
    languages: Array.from(languages),
    frameworks: Array.from(frameworks),
    packageManagers: Array.from(packageManagers),
    infrastructure: Array.from(infrastructure),
    hasLockfile,
    fileCount,
  };
}

