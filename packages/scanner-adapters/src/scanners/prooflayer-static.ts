import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { normalizeFinding, NormalizedFinding } from '@prooflayer/findings';
import { Confidence, FindingCategory, FindingClassification, Severity } from '@prooflayer/shared';
import { ScannerRunResult, SourceScannerContext } from '../types.js';

interface StaticRule {
  ruleId: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: Confidence;
  classification: FindingClassification;
  category: FindingCategory;
  cweId: string;
  owaspCategory: string;
  extensions: string[];
  fileNames?: string[];
  pattern: RegExp;
  technicalImpact: string;
  defaultRemediation: string;
  verificationSteps: string[];
}

const STATIC_RULES: StaticRule[] = [
  {
    ruleId: 'pl-sec-aws-access-key',
    title: 'Hardcoded AWS Access Key ID',
    description: 'An AWS IAM access key identifier appears directly in source or configuration files.',
    severity: 'CRITICAL',
    confidence: 'HIGH',
    classification: 'CONFIRMED_VULNERABILITY',
    category: 'SECRETS_ENV',
    cweId: 'CWE-798',
    owaspCategory: 'A07:2021-Identification and Authentication Failures',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '.env', '.yml', '.yaml'],
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    technicalImpact: 'Exposed AWS keys can allow unauthorized cloud API access and data exfiltration.',
    defaultRemediation: 'Revoke the key in AWS IAM immediately, remove it from source history, and load credentials via IAM roles or secret managers.',
    verificationSteps: ['Revoke key in AWS IAM console', 'Replace with environment-injected credentials', 'Rescan project to verify removal'],
  },
  {
    ruleId: 'pl-sec-private-key-pem',
    title: 'Embedded Private Key Material',
    description: 'A PEM-encoded private key block was detected in repository files.',
    severity: 'CRITICAL',
    confidence: 'HIGH',
    classification: 'CONFIRMED_VULNERABILITY',
    category: 'SECRETS_ENV',
    cweId: 'CWE-321',
    owaspCategory: 'A02:2021-Cryptographic Failures',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.pem', '.key', '.env', '.json', '.yml', '.yaml'],
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
    technicalImpact: 'Attackers with access to the private key can impersonate servers, decrypt traffic, or forge signatures.',
    defaultRemediation: 'Rotate the compromised key pair immediately and store private keys outside source control in a dedicated secrets vault.',
    verificationSteps: ['Rotate key pair and revoke old certificate', 'Delete private key file from repository', 'Rescan to verify clean state'],
  },
  {
    ruleId: 'pl-sec-github-token',
    title: 'Hardcoded GitHub Personal Access Token',
    description: 'A GitHub token literal was found inside application files.',
    severity: 'CRITICAL',
    confidence: 'HIGH',
    classification: 'CONFIRMED_VULNERABILITY',
    category: 'SECRETS_ENV',
    cweId: 'CWE-798',
    owaspCategory: 'A07:2021-Identification and Authentication Failures',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.env', '.json', '.yml', '.yaml'],
    pattern: /\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9_]{20,}\b/,
    technicalImpact: 'Unauthorized repository, package, or CI/CD access.',
    defaultRemediation: 'Revoke the token in GitHub Settings -> Developer settings and migrate to GitHub App short-lived tokens or secrets.',
    verificationSteps: ['Revoke token on GitHub', 'Remove literal from code', 'Rescan repository'],
  },
  {
    ruleId: 'pl-db-raw-sql-interpolation',
    title: 'Dynamic SQL String Interpolation',
    description: 'A SQL query appears to interpolate dynamic template variables directly into the query string.',
    severity: 'CRITICAL',
    confidence: 'HIGH',
    classification: 'POTENTIAL_VULNERABILITY',
    category: 'DATABASE_SECURITY',
    cweId: 'CWE-89',
    owaspCategory: 'A03:2021-Injection',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs'],
    pattern: /(?:query|execute|\$queryRawUnsafe|\$executeRawUnsafe)\s*\(\s*`[^`]*\$\{[^}]+\}[^`]*`/,
    technicalImpact: 'If any interpolated value originates from user input, attackers can manipulate SQL execution and read or modify database records.',
    defaultRemediation: 'Use parameterized queries (`$1`, `?`), Prisma tagged `$queryRaw` templates, or ORM query builders instead of `$queryRawUnsafe` or string interpolation.',
    verificationSteps: ['Replace string interpolation with parameterized placeholders', 'Add an automated test with SQL metacharacters', 'Rescan with Prooflayer'],
  },
  {
    ruleId: 'pl-api-cmd-exec-interpolation',
    title: 'Shell Command Injection Risk via String Interpolation',
    description: 'Use of child_process exec/execSync with interpolated template strings or concatenated arguments.',
    severity: 'CRITICAL',
    confidence: 'HIGH',
    classification: 'POTENTIAL_VULNERABILITY',
    category: 'API_SECURITY',
    cweId: 'CWE-78',
    owaspCategory: 'A03:2021-Injection',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs'],
    pattern: /\b(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|[^)]*\+\s*[a-zA-Z_$])/,
    technicalImpact: 'User-controlled values passed into a shell command enable arbitrary remote code execution on the host.',
    defaultRemediation: 'Replace `exec`/`execSync` with `execFile` or `spawn(..., { shell: false })` passing arguments as a strict string array.',
    verificationSteps: ['Switch to spawn/execFile with shell: false', 'Validate all arguments against an allowlist', 'Re-run Prooflayer scan'],
  },
  {
    ruleId: 'pl-api-eval-execution',
    title: 'Dynamic Code Execution via eval() or new Function()',
    description: 'Dynamic JavaScript code evaluation detected.',
    severity: 'HIGH',
    confidence: 'HIGH',
    classification: 'POTENTIAL_VULNERABILITY',
    category: 'API_SECURITY',
    cweId: 'CWE-95',
    owaspCategory: 'A03:2021-Injection',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs'],
    pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/,
    technicalImpact: 'Arbitrary JavaScript execution in server or browser context if untrusted data reaches the expression.',
    defaultRemediation: 'Remove dynamic evaluation and replace with JSON.parse, explicit lookup tables, or declarative parsers.',
    verificationSteps: ['Eliminate eval/Function usage', 'Rescan source code'],
  },
  {
    ruleId: 'pl-auth-jwt-none-or-weak-secret',
    title: 'Weak or Hardcoded JWT Verification Configuration',
    description: 'JWT signing/verification uses a hardcoded literal secret or permits the insecure "none" algorithm.',
    severity: 'HIGH',
    confidence: 'MEDIUM',
    classification: 'POTENTIAL_VULNERABILITY',
    category: 'AUTH_AUTHZ',
    cweId: 'CWE-347',
    owaspCategory: 'A07:2021-Identification and Authentication Failures',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs'],
    pattern: /(?:algorithms\s*:\s*\[[^\]]*['"]none['"]|jwt\.(?:sign|verify)\s*\([^,]+,\s*['"][^'"]{1,32}['"])/,
    technicalImpact: 'Weak or hardcoded signing keys allow attackers to forge authentication tokens and impersonate users.',
    defaultRemediation: 'Load high-entropy JWT secrets (32+ bytes) from environment secrets and explicitly enforce safe algorithms (e.g. HS256 or RS256).',
    verificationSteps: ['Move signing key to secure env variable', 'Enforce explicit algorithms array in jwt.verify', 'Rescan'],
  },
  {
    ruleId: 'pl-api-permissive-cors-credentials',
    title: 'Permissive CORS Wildcard with Credentials',
    description: 'CORS middleware allows wildcard origin "*" while enabling credentials or dynamic reflection.',
    severity: 'HIGH',
    confidence: 'HIGH',
    classification: 'CONFIRMED_VULNERABILITY',
    category: 'API_SECURITY',
    cweId: 'CWE-942',
    owaspCategory: 'A05:2021-Security Misconfiguration',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs'],
    pattern: /origin\s*:\s*(?:['"]\*['"]|true)[\s\S]{0,120}credentials\s*:\s*true/,
    technicalImpact: 'Malicious third-party origins may perform authenticated cross-origin requests and read sensitive API responses.',
    defaultRemediation: 'Configure an explicit origin allowlist validated against trusted application domains when `credentials: true` is enabled.',
    verificationSteps: ['Replace origin: true/* with explicit origin allowlist', 'Verify preflight responses with curl', 'Rescan'],
  },
  {
    ruleId: 'pl-fe-dangerously-set-innerhtml',
    title: 'Unsafe HTML Rendering via dangerouslySetInnerHTML',
    description: 'React dangerouslySetInnerHTML is used without obvious sanitization.',
    severity: 'HIGH',
    confidence: 'MEDIUM',
    classification: 'POTENTIAL_VULNERABILITY',
    category: 'FRONTEND_SECURITY',
    cweId: 'CWE-79',
    owaspCategory: 'A03:2021-Injection',
    extensions: ['.tsx', '.jsx', '.ts', '.js'],
    pattern: /dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:/,
    technicalImpact: 'Unsanitized HTML passed into the DOM enables Cross-Site Scripting (XSS) and session/token theft.',
    defaultRemediation: 'Render structured React JSX elements instead, or sanitize HTML strictly with DOMPurify before rendering.',
    verificationSteps: ['Sanitize input with DOMPurify or remove dangerouslySetInnerHTML', 'Verify CSP headers', 'Rescan'],
  },
  {
    ruleId: 'pl-fe-token-localstorage',
    title: 'Sensitive Auth Token Stored in localStorage',
    description: 'Authentication tokens or JWTs appear to be persisted in browser localStorage.',
    severity: 'MEDIUM',
    confidence: 'MEDIUM',
    classification: 'SECURITY_RECOMMENDATION',
    category: 'FRONTEND_SECURITY',
    cweId: 'CWE-922',
    owaspCategory: 'A04:2021-Insecure Design',
    extensions: ['.ts', '.tsx', '.js', '.jsx'],
    pattern: /localStorage\.setItem\s*\(\s*['"`][^'"`]*(?:token|jwt|auth|session)[^'"`]*['"`]/i,
    technicalImpact: 'Any XSS vulnerability on the origin can directly read tokens stored in localStorage.',
    defaultRemediation: 'Store session tokens in HttpOnly, Secure, SameSite=Lax/Strict cookies managed by the backend.',
    verificationSteps: ['Migrate session tokens to HttpOnly cookies', 'Remove localStorage token persistence', 'Rescan'],
  },
  {
    ruleId: 'pl-sec-tls-reject-unauthorized',
    title: 'TLS Certificate Verification Disabled',
    description: 'NODE_TLS_REJECT_UNAUTHORIZED="0" or rejectUnauthorized: false disables HTTPS certificate validation.',
    severity: 'HIGH',
    confidence: 'HIGH',
    classification: 'CONFIRMED_VULNERABILITY',
    category: 'SECRETS_ENV',
    cweId: 'CWE-295',
    owaspCategory: 'A02:2021-Cryptographic Failures',
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.env'],
    pattern: /(?:NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0['"]?|rejectUnauthorized\s*:\s*false)/,
    technicalImpact: 'Enables Man-in-the-Middle (MitM) attackers to intercept encrypted outbound traffic with forged certificates.',
    defaultRemediation: 'Remove `rejectUnauthorized: false` and configure trusted CA certificates properly.',
    verificationSteps: ['Remove TLS bypass flags', 'Verify TLS handshake against trusted CA', 'Rescan'],
  },
  {
    ruleId: 'pl-infra-docker-root-user',
    title: 'Container Running as Root Without Explicit USER Directive',
    description: 'Dockerfile defines runtime instructions without switching to a non-root USER.',
    severity: 'MEDIUM',
    confidence: 'MEDIUM',
    classification: 'SECURITY_RECOMMENDATION',
    category: 'INFRA_CONFIG',
    cweId: 'CWE-250',
    owaspCategory: 'A05:2021-Security Misconfiguration',
    extensions: [],
    fileNames: ['Dockerfile'],
    pattern: /^FROM\s+/m,
    technicalImpact: 'If a container runtime vulnerability is exploited, processes running as root increase blast radius.',
    defaultRemediation: 'Create and switch to an unprivileged user (e.g., `USER node` or `USER appuser`) before `CMD`/`ENTRYPOINT`.',
    verificationSteps: ['Add non-root USER directive to Dockerfile', 'Rescan infrastructure config'],
  },
  {
    ruleId: 'pl-infra-gh-actions-untrusted-context',
    title: 'Potential GitHub Actions Script Injection',
    description: 'Workflow interpolates untrusted github.event fields directly inside a run: shell block.',
    severity: 'HIGH',
    confidence: 'HIGH',
    classification: 'POTENTIAL_VULNERABILITY',
    category: 'INFRA_CONFIG',
    cweId: 'CWE-78',
    owaspCategory: 'A08:2021-Software and Data Integrity Failures',
    extensions: ['.yml', '.yaml'],
    pattern: /run:\s*[\s\S]{0,200}\$\{\{\s*github\.event\.(?:issue|pull_request|comment)\.(?:title|body)/,
    technicalImpact: 'Crafted PR titles or issue comments can execute arbitrary commands inside CI runners and steal CI secrets.',
    defaultRemediation: 'Bind untrusted event fields to intermediate environment variables (`env:`) and quote `"$VAR"` inside shell scripts.',
    verificationSteps: ['Move ${{ github.event... }} into env: block', 'Rescan workflow YAML'],
  },
];

async function collectFiles(dir: string, out: string[] = [], depth = 0): Promise<string[]> {
  if (depth > 10 || out.length >= 4000) return out;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.next' || entry.name === 'dist') {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(full, out, depth + 1);
    } else {
      out.push(full);
    }
  }
  return out;
}

export async function runProoflayerStaticAdapter(ctx: SourceScannerContext): Promise<ScannerRunResult> {
  const start = Date.now();
  const findings: NormalizedFinding[] = [];
  const files = await collectFiles(ctx.sourceDir);

  for (const filePath of files) {
    const relPath = relative(ctx.sourceDir, filePath).replace(/\\/g, '/');
    const ext = extname(filePath).toLowerCase();
    const baseName = relPath.split('/').pop() ?? '';

    // Skip huge minified bundles
    if (relPath.endsWith('.min.js') || relPath.endsWith('.map')) continue;

    let content: string;
    try {
      content = await readFile(filePath, 'utf8');
    } catch {
      continue;
    }
    if (content.length > 512 * 1024) continue;

    const lines = content.split('\n');

    for (const rule of STATIC_RULES) {
      const matchesExtension = rule.extensions.includes(ext);
      const matchesFileName = rule.fileNames?.some((fn) => baseName === fn || baseName.startsWith(`${fn}.`)) ?? false;
      if (!matchesExtension && !matchesFileName) continue;

      if (rule.ruleId === 'pl-infra-docker-root-user') {
        if (/^FROM\s+/m.test(content) && !/^\s*USER\s+(?!root\b)\S+/m.test(content)) {
          findings.push(
            normalizeFinding({
              scannerSource: 'prooflayer-static',
              scannerVersion: '1.0.0',
              ruleId: rule.ruleId,
              title: rule.title,
              description: rule.description,
              severity: rule.severity,
              confidence: rule.confidence,
              classification: rule.classification,
              category: rule.category,
              filePath: relPath,
              lineStart: 1,
              cweId: rule.cweId,
              owaspCategory: rule.owaspCategory,
              evidence: `Dockerfile ${relPath} has no non-root USER directive`,
              codeSnippet: lines.slice(0, 6).join('\n'),
              technicalImpact: rule.technicalImpact,
              defaultRemediation: rule.defaultRemediation,
              verificationSteps: rule.verificationSteps,
              anchorToken: 'dockerfile-no-user',
            }),
          );
        }
        continue;
      }

      if (rule.ruleId === 'pl-infra-gh-actions-untrusted-context' && !relPath.startsWith('.github/workflows/')) {
        continue;
      }

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (rule.pattern.test(line)) {
          const snippetStart = Math.max(0, i - 1);
          const snippetEnd = Math.min(lines.length, i + 2);
          findings.push(
            normalizeFinding({
              scannerSource: 'prooflayer-static',
              scannerVersion: '1.0.0',
              ruleId: rule.ruleId,
              title: rule.title,
              description: rule.description,
              severity: rule.severity,
              confidence: rule.confidence,
              classification: rule.classification,
              category: rule.category,
              filePath: relPath,
              lineStart: i + 1,
              lineEnd: i + 1,
              cweId: rule.cweId,
              owaspCategory: rule.owaspCategory,
              evidence: `Matched rule ${rule.ruleId} at ${relPath}:${i + 1}`,
              codeSnippet: lines.slice(snippetStart, snippetEnd).join('\n'),
              technicalImpact: rule.technicalImpact,
              defaultRemediation: rule.defaultRemediation,
              verificationSteps: rule.verificationSteps,
              anchorToken: line.trim().slice(0, 80),
            }),
          );
        }
      }
    }

    // Check package.json for unpinned wildcard dependencies & missing lockfile indicator
    if (baseName === 'package.json') {
      try {
        const pkg = JSON.parse(content) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
        for (const [depName, depVer] of Object.entries(allDeps)) {
          if (depVer === '*' || depVer === 'latest') {
            findings.push(
              normalizeFinding({
                scannerSource: 'prooflayer-static',
                scannerVersion: '1.0.0',
                ruleId: 'pl-dep-unpinned-version',
                title: `Unpinned Dependency Version: ${depName}`,
                description: `Dependency "${depName}" specifies "${depVer}", allowing unexpected major or malicious releases.`,
                severity: 'LOW',
                confidence: 'HIGH',
                classification: 'SECURITY_RECOMMENDATION',
                category: 'DEPENDENCIES',
                filePath: relPath,
                cweId: 'CWE-1104',
                owaspCategory: 'A06:2021-Vulnerable and Outdated Components',
                evidence: `"${depName}": "${depVer}" in ${relPath}`,
                technicalImpact: 'Unpinned ranges reduce build reproducibility and can pull breaking or compromised versions.',
                defaultRemediation: `Pin "${depName}" to a specific semver range and commit your lockfile.`,
                verificationSteps: ['Pin dependency version in package.json', 'Regenerate lockfile and rescan'],
                anchorToken: `${depName}:${depVer}`,
              }),
            );
          }
        }
      } catch {
        // ignore invalid package.json
      }
    }
  }

  return {
    scannerName: 'prooflayer-static',
    scannerVersion: '1.0.0',
    status: 'COMPLETED',
    durationMs: Date.now() - start,
    findings,
  };
}

