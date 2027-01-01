import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';

export interface DetectedTechStack {
  languages: string[];
  frameworks: string[];
  packageManagers: string[];
  infrastructure: string[];
  hasLockfile: boolean;
  fileCount: number;
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  'coverage',
  '.turbo',
  '.svelte-kit',
  '.gradle',
  '.mvn',
]);

const MAX_WALK_DEPTH = 8;
const MAX_WALK_ENTRIES = 20000;
const MAX_MANIFEST_BYTES = 512 * 1024;

const EXTENSION_LANGUAGES: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.py': 'Python',
  '.go': 'Go',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.kts': 'Kotlin',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.cs': 'C#',
  '.fs': 'F#',
  '.c': 'C',
  '.h': 'C',
  '.cpp': 'C++',
  '.cc': 'C++',
  '.cxx': 'C++',
  '.hpp': 'C++',
  '.rs': 'Rust',
  '.swift': 'Swift',
  '.dart': 'Dart',
  '.scala': 'Scala',
  '.ex': 'Elixir',
  '.exs': 'Elixir',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.sql': 'SQL',
  '.html': 'HTML',
  '.css': 'CSS',
  '.scss': 'CSS',
  '.vue': 'Vue',
  '.svelte': 'Svelte',
  '.r': 'R',
  '.lua': 'Lua',
  '.zig': 'Zig',
  '.hs': 'Haskell',
  '.pl': 'Perl',
};

const LOCKFILE_MANAGERS: Record<string, string> = {
  'pnpm-lock.yaml': 'pnpm',
  'package-lock.json': 'npm',
  'yarn.lock': 'yarn',
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'poetry.lock': 'Poetry',
  'uv.lock': 'uv',
  'pipfile.lock': 'Pipenv',
  'go.sum': 'Go modules',
  'cargo.lock': 'Cargo',
  'gemfile.lock': 'Bundler',
  'composer.lock': 'Composer',
  'mix.lock': 'Mix',
  'pubspec.lock': 'pub',
  'packages.lock.json': 'NuGet',
  'flake.lock': 'Nix',
};

const NODE_FRAMEWORKS: Array<[string, string]> = [
  ['next', 'Next.js'],
  ['react', 'React'],
  ['react-native', 'React Native'],
  ['vue', 'Vue.js'],
  ['nuxt', 'Nuxt'],
  ['@angular/core', 'Angular'],
  ['svelte', 'Svelte'],
  ['@sveltejs/kit', 'SvelteKit'],
  ['express', 'Express'],
  ['@nestjs/core', 'NestJS'],
  ['fastify', 'Fastify'],
  ['koa', 'Koa'],
  ['hono', 'Hono'],
  ['@remix-run/react', 'Remix'],
  ['astro', 'Astro'],
  ['gatsby', 'Gatsby'],
  ['@strapi/strapi', 'Strapi'],
  ['prisma', 'Prisma'],
  ['@prisma/client', 'Prisma'],
  ['drizzle-orm', 'Drizzle ORM'],
  ['typeorm', 'TypeORM'],
  ['sequelize', 'Sequelize'],
  ['mongoose', 'Mongoose'],
  ['tailwindcss', 'Tailwind CSS'],
  ['@reduxjs/toolkit', 'Redux'],
  ['graphql', 'GraphQL'],
  ['@apollo/server', 'Apollo'],
  ['electron', 'Electron'],
  ['vite', 'Vite'],
  ['webpack', 'Webpack'],
];

const PYTHON_FRAMEWORKS: Array<[RegExp, string]> = [
  [/^(django)([<>=!~\[;]|$)/im, 'Django'],
  [/^(flask)([<>=!~\[;]|$)/im, 'Flask'],
  [/^(fastapi)([<>=!~\[;]|$)/im, 'FastAPI'],
  [/^(starlette)([<>=!~\[;]|$)/im, 'Starlette'],
  [/^(pyramid)([<>=!~\[;]|$)/im, 'Pyramid'],
  [/^(tornado)([<>=!~\[;]|$)/im, 'Tornado'],
  [/^(celery)([<>=!~\[;]|$)/im, 'Celery'],
  [/^(airflow)([<>=!~\[;]|$)/im, 'Apache Airflow'],
  [/^(sqlalchemy)([<>=!~\[;]|$)/im, 'SQLAlchemy'],
];

const GO_FRAMEWORKS: Array<[string, string]> = [
  ['gin-gonic/gin', 'Gin'],
  ['labstack/echo', 'Echo'],
  ['gofiber/fiber', 'Fiber'],
  ['gorilla/mux', 'Gorilla Mux'],
  ['go-chi/chi', 'chi'],
  ['gorm.io/gorm', 'GORM'],
];

const RUST_FRAMEWORKS: Array<[string, string]> = [
  ['actix-web', 'Actix Web'],
  ['axum', 'Axum'],
  ['rocket', 'Rocket'],
  ['tokio', 'Tokio'],
];

const JVM_FRAMEWORKS: Array<[RegExp, string]> = [
  [/spring-boot|springframework\.boot/i, 'Spring Boot'],
  [/springframework/i, 'Spring'],
  [/quarkus/i, 'Quarkus'],
  [/micronaut/i, 'Micronaut'],
  [/hibernate/i, 'Hibernate'],
  [/jakarta/i, 'Jakarta EE'],
  [/playframework/i, 'Play Framework'],
];

const PHP_FRAMEWORKS: Array<[string, string]> = [
  ['laravel/framework', 'Laravel'],
  ['symfony/', 'Symfony'],
  ['wordpress', 'WordPress'],
  ['codeigniter', 'CodeIgniter'],
  ['cakephp/', 'CakePHP'],
];

const RUBY_FRAMEWORKS: Array<[RegExp, string]> = [
  [/\brails\b/i, 'Ruby on Rails'],
  [/\bsinatra\b/i, 'Sinatra'],
  [/\bhanami\b/i, 'Hanami'],
];

const DOTNET_FRAMEWORKS: Array<[RegExp, string]> = [
  [/Microsoft\.AspNetCore/i, 'ASP.NET Core'],
  [/Microsoft\.EntityFramework/i, 'Entity Framework'],
  [/Blazor/i, 'Blazor'],
];

function hasNamedEntry(entries: Set<string>, name: string): boolean {
  return entries.has(name.toLowerCase());
}

async function readSmallFile(filePath: string): Promise<string | null> {
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) return null;
    return await readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

export async function detectTechStack(rootDir: string): Promise<DetectedTechStack> {
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const packageManagers = new Set<string>();
  const infrastructure = new Set<string>();
  const seenFiles = new Set<string>();
  const manifestTexts = new Map<string, string>();
  let hasLockfile = false;
  let fileCount = 0;
  let visitedEntries = 0;

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > MAX_WALK_DEPTH || visitedEntries >= MAX_WALK_ENTRIES) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visitedEntries >= MAX_WALK_ENTRIES) return;
      if (entry.name === '__MACOSX' || entry.name === '.DS_Store') continue;
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(lower)) continue;
        visitedEntries += 1;
        if (lower === '.github') infrastructure.add('GitHub Actions');
        if (lower === 'k8s' || lower === 'kubernetes') infrastructure.add('Kubernetes');
        await walk(join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        visitedEntries += 1;
        fileCount += 1;
        seenFiles.add(lower);

        const ext = extname(lower);
        const language = EXTENSION_LANGUAGES[ext];
        if (language) languages.add(language);
        if (lower === 'vue') frameworks.add('Vue.js');
        if (lower === 'svelte') frameworks.add('Svelte');

        const lockManager = LOCKFILE_MANAGERS[lower];
        if (lockManager) {
          packageManagers.add(lockManager);
          hasLockfile = true;
        }
        if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) infrastructure.add('Docker');
        if (lower === 'docker-compose.yml' || lower === 'docker-compose.yaml') infrastructure.add('Docker Compose');
        if (ext === '.tf' || lower.startsWith('terraform.')) infrastructure.add('Terraform');
        if (lower === 'chart.yaml') infrastructure.add('Helm');
        if (lower === 'nginx.conf') infrastructure.add('Nginx');
        if (lower === 'vercel.json') infrastructure.add('Vercel');
        if (lower === 'serverless.yml' || lower === 'serverless.yaml') infrastructure.add('Serverless');
        if (lower === 'jenkinsfile') infrastructure.add('Jenkins');
        if (lower === '.gitlab-ci.yml') infrastructure.add('GitLab CI');
        if (lower.endsWith('.yaml') || lower.endsWith('.yml')) {
          if (lower.includes('deployment') || lower.includes('service') || lower.includes('ingress')) {
            infrastructure.add('Kubernetes');
          }
        }

        const interestingManifests = new Set([
          'package.json',
          'requirements.txt',
          'pyproject.toml',
          'pipfile',
          'setup.py',
          'manage.py',
          'go.mod',
          'cargo.toml',
          'pom.xml',
          'composer.json',
          'gemfile',
          'pubspec.yaml',
          'package.swift',
          'mix.exs',
          'build.sbt',
        ]);
        const isCsproj = lower.endsWith('.csproj') || lower.endsWith('.fsproj');
        const isGradle = lower === 'build.gradle' || lower === 'build.gradle.kts';
        if (interestingManifests.has(lower) || isCsproj || isGradle) {
          const text = await readSmallFile(join(dir, entry.name));
          if (text !== null) {
            manifestTexts.set(lower, text);
            if (isCsproj) manifestTexts.set('__csproj__', (manifestTexts.get('__csproj__') ?? '') + '\n' + text);
            if (isGradle) manifestTexts.set('__gradle__', (manifestTexts.get('__gradle__') ?? '') + '\n' + text);
          }
        }
      }
    }
  }

  await walk(rootDir, 0);

  // Node.js / TypeScript ecosystem
  const nodePkg = manifestTexts.get('package.json');
  if (nodePkg) {
    try {
      const pkg = JSON.parse(nodePkg) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
        packageManager?: string;
      };
      const allDeps = {
        ...pkg.dependencies,
        ...pkg.devDependencies,
        ...pkg.peerDependencies,
      };
      for (const [dep, label] of NODE_FRAMEWORKS) {
        if (allDeps[dep]) frameworks.add(label);
      }
      if (allDeps['typescript']) languages.add('TypeScript');
      if (pkg.packageManager) {
        const pm = pkg.packageManager.split('@')[0]?.toLowerCase();
        if (pm === 'pnpm' || pm === 'npm' || pm === 'yarn' || pm === 'bun') {
          packageManagers.add(pm === 'pnpm' ? 'pnpm' : pm === 'npm' ? 'npm' : pm === 'yarn' ? 'yarn' : 'bun');
        }
      }
      if (!languages.has('TypeScript')) languages.add('JavaScript');
    } catch {
      // ignore malformed package.json during passive stack detection
    }
  }

  // Python
  if (
    hasNamedEntry(seenFiles, 'requirements.txt') ||
    hasNamedEntry(seenFiles, 'pyproject.toml') ||
    hasNamedEntry(seenFiles, 'pipfile') ||
    hasNamedEntry(seenFiles, 'setup.py') ||
    hasNamedEntry(seenFiles, 'manage.py')
  ) {
    languages.add('Python');
    const pyManifest = [
      manifestTexts.get('requirements.txt'),
      manifestTexts.get('pyproject.toml'),
      manifestTexts.get('pipfile'),
      manifestTexts.get('setup.py'),
    ]
      .filter(Boolean)
      .join('\n');
    for (const [pattern, label] of PYTHON_FRAMEWORKS) {
      if (pattern.test(pyManifest)) frameworks.add(label);
    }
    if (hasNamedEntry(seenFiles, 'requirements.txt')) packageManagers.add('pip');
    if (hasNamedEntry(seenFiles, 'pipfile')) packageManagers.add('Pipenv');
    if (pyManifest.includes('[tool.poetry]')) packageManagers.add('Poetry');
  }

  // Go
  const goMod = manifestTexts.get('go.mod');
  if (goMod) {
    languages.add('Go');
    packageManagers.add('Go modules');
    hasLockfile = true;
    for (const [dep, label] of GO_FRAMEWORKS) {
      if (goMod.includes(dep)) frameworks.add(label);
    }
  }

  // Rust
  const cargoToml = manifestTexts.get('cargo.toml');
  if (cargoToml) {
    languages.add('Rust');
    packageManagers.add('Cargo');
    hasLockfile = true;
    for (const [dep, label] of RUST_FRAMEWORKS) {
      if (cargoToml.includes(dep)) frameworks.add(label);
    }
  }

  // JVM (Java / Kotlin / Scala)
  const jvmManifest = [manifestTexts.get('pom.xml'), manifestTexts.get('__gradle__'), manifestTexts.get('build.sbt')]
    .filter(Boolean)
    .join('\n');
  if (jvmManifest || languages.has('Java') || languages.has('Kotlin')) {
    if (hasNamedEntry(seenFiles, 'pom.xml') || hasNamedEntry(seenFiles, 'mvnw')) packageManagers.add('Maven');
    if (manifestTexts.get('__gradle__') || hasNamedEntry(seenFiles, 'gradlew')) packageManagers.add('Gradle');
    for (const [pattern, label] of JVM_FRAMEWORKS) {
      if (pattern.test(jvmManifest)) frameworks.add(label);
    }
  }
  if (manifestTexts.get('build.sbt')) packageManagers.add('sbt');

  // PHP
  const composerJson = manifestTexts.get('composer.json');
  if (composerJson) {
    languages.add('PHP');
    packageManagers.add('Composer');
    for (const [dep, label] of PHP_FRAMEWORKS) {
      if (composerJson.toLowerCase().includes(dep.toLowerCase())) frameworks.add(label);
    }
  }

  // Ruby
  const gemfile = manifestTexts.get('gemfile');
  if (gemfile) {
    languages.add('Ruby');
    packageManagers.add('Bundler');
    for (const [pattern, label] of RUBY_FRAMEWORKS) {
      if (pattern.test(gemfile)) frameworks.add(label);
    }
  }

  // .NET
  const dotnetManifest = manifestTexts.get('__csproj__');
  if (dotnetManifest) {
    languages.add('C#');
    packageManagers.add('NuGet');
    for (const [pattern, label] of DOTNET_FRAMEWORKS) {
      if (pattern.test(dotnetManifest)) frameworks.add(label);
    }
  }

  // Mobile / other manifest-driven ecosystems
  const pubspec = manifestTexts.get('pubspec.yaml');
  if (pubspec) {
    languages.add('Dart');
    packageManagers.add('pub');
    hasLockfile = true;
    if (pubspec.toLowerCase().includes('flutter')) frameworks.add('Flutter');
  }
  const packageSwift = manifestTexts.get('package.swift');
  if (packageSwift) {
    languages.add('Swift');
    packageManagers.add('SwiftPM');
    if (/vapor/i.test(packageSwift)) frameworks.add('Vapor');
    if (/swiftui/i.test(packageSwift)) frameworks.add('SwiftUI');
  }
  const mixExs = manifestTexts.get('mix.exs');
  if (mixExs) {
    languages.add('Elixir');
    packageManagers.add('Mix');
    if (/phoenix/i.test(mixExs)) frameworks.add('Phoenix');
  }
  if (manifestTexts.get('build.sbt')) {
    languages.add('Scala');
    if (/play/i.test(jvmManifest)) frameworks.add('Play Framework');
    if (/akka/i.test(jvmManifest)) frameworks.add('Akka');
  }

  return {
    languages: Array.from(languages).sort(),
    frameworks: Array.from(frameworks).sort(),
    packageManagers: Array.from(packageManagers).sort(),
    infrastructure: Array.from(infrastructure).sort(),
    hasLockfile,
    fileCount,
  };
}
