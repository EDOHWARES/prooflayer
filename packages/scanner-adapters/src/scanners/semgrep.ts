import { normalizeFinding } from '@prooflayer/findings';
import { Confidence, FindingCategory, Severity } from '@prooflayer/shared';
import { stat } from 'node:fs/promises';
import { CliExecResult, runScannerCommand } from '../exec.js';
import { ScannerRunResult, SourceScannerContext } from '../types.js';

interface SemgrepResultItem {
  check_id: string;
  path: string;
  start: { line: number };
  end: { line: number };
  extra?: {
    message?: string;
    severity?: string;
    lines?: string;
    metadata?: {
      cwe?: string | string[];
      owasp?: string | string[];
      confidence?: string;
      category?: string;
    };
  };
}

const DEFAULT_SEMGREP_TIMEOUT_MS = 300_000;
const OFFLINE_RULES_DIR = process.env.SEMGREP_OFFLINE_RULES_DIR ?? '/opt/semgrep/rules';
const REGISTRY_FAILURE_PATTERN =
  /registry|network|fetch|connection|unable to|could not|timed?\s*out|http|dns|error while running rules/i;

function mapSemgrepSeverity(sev?: string): Severity {
  switch ((sev ?? '').toUpperCase()) {
    case 'ERROR':
    case 'CRITICAL':
      return 'HIGH';
    case 'WARNING':
      return 'MEDIUM';
    default:
      return 'LOW';
  }
}

function mapSemgrepCategory(checkId: string, cat?: string): FindingCategory {
  const combined = `${checkId} ${cat ?? ''}`.toLowerCase();
  if (combined.includes('sql') || combined.includes('mongo') || combined.includes('prisma')) return 'DATABASE_SECURITY';
  if (combined.includes('jwt') || combined.includes('auth') || combined.includes('session')) return 'AUTH_AUTHZ';
  if (combined.includes('secret') || combined.includes('key') || combined.includes('password')) return 'SECRETS_ENV';
  if (combined.includes('react') || combined.includes('xss') || combined.includes('dom') || combined.includes('html')) {
    return 'FRONTEND_SECURITY';
  }
  if (combined.includes('docker') || combined.includes('yaml') || combined.includes('terraform')) return 'INFRA_CONFIG';
  return 'API_SECURITY';
}

function parseSemgrepResults(
  execRes: CliExecResult,
  version: string,
  sourceDir: string,
  diagnostic?: string,
  durationMs = execRes.durationMs,
): ScannerRunResult {
  try {
    const parsed = JSON.parse(execRes.stdout || '{}') as { results?: SemgrepResultItem[] };
    if (!Array.isArray(parsed.results)) {
      throw new Error('Semgrep JSON output is missing the results array');
    }
    const findings = parsed.results.map((item) => {
      const relPath = item.path.startsWith(sourceDir)
        ? item.path.slice(sourceDir.length).replace(/^\/+/, '')
        : item.path;
      const confRaw = (item.extra?.metadata?.confidence ?? 'MEDIUM').toUpperCase();
      const confidence: Confidence = confRaw === 'HIGH' || confRaw === 'LOW' ? confRaw : 'MEDIUM';
      const cweRaw = item.extra?.metadata?.cwe;
      const cweId = Array.isArray(cweRaw) ? cweRaw[0] : cweRaw;
      const owaspRaw = item.extra?.metadata?.owasp;
      const owaspCategory = Array.isArray(owaspRaw) ? owaspRaw[0] : owaspRaw;

      return normalizeFinding({
        scannerSource: 'semgrep',
        scannerVersion: version,
        ruleId: item.check_id,
        title: `Semgrep: ${item.check_id.split('.').slice(-1)[0] ?? item.check_id}`,
        description: item.extra?.message ?? 'Static analysis rule triggered by Semgrep.',
        severity: mapSemgrepSeverity(item.extra?.severity),
        confidence,
        classification: confidence === 'HIGH' ? 'CONFIRMED_VULNERABILITY' : 'POTENTIAL_VULNERABILITY',
        category: mapSemgrepCategory(item.extra?.metadata?.category ?? item.check_id),
        filePath: relPath,
        lineStart: item.start.line,
        lineEnd: item.end.line,
        cweId,
        owaspCategory,
        evidence: `${item.check_id} matched in ${relPath}:${item.start.line}`,
        codeSnippet: item.extra?.lines,
        technicalImpact: item.extra?.message ?? 'Potential code-level security weakness detected by SAST.',
        defaultRemediation: 'Review the flagged expression and apply parameterized APIs, strict validation, or safe encoding.',
        verificationSteps: ['Update the flagged line in source code', 'Re-run Prooflayer source scan to verify resolution'],
        anchorToken: item.extra?.lines?.slice(0, 80),
      });
    });

    return {
      scannerName: 'semgrep',
      scannerVersion: version,
      status: 'COMPLETED',
      durationMs,
      diagnostic,
      findings,
    };
  } catch (err) {
    return {
      scannerName: 'semgrep',
      scannerVersion: version,
      status: 'FAILED',
      durationMs,
      diagnostic: `Failed to parse Semgrep JSON output: ${err instanceof Error ? err.message : String(err)}`,
      findings: [],
    };
  }
}

async function hasOfflineRules(): Promise<boolean> {
  try {
    return (await stat(OFFLINE_RULES_DIR)).isDirectory();
  } catch {
    return false;
  }
}

export async function runSemgrepAdapter(ctx: SourceScannerContext): Promise<ScannerRunResult> {
  const timeoutMs = Math.max(30_000, ctx.timeoutMs ?? DEFAULT_SEMGREP_TIMEOUT_MS);
  const ver = await runScannerCommand('semgrep', ['--version'], { timeoutMs: 10_000 });
  const versionOutput = ver.stdout.trim();
  const versionLooksValid = /\d+\.\d+/.test(versionOutput);
  if (!ver.found || (ver.exitCode !== 0 && !versionLooksValid)) {
    return {
      scannerName: 'semgrep',
      scannerVersion: versionLooksValid ? versionOutput : null,
      status: 'UNAVAILABLE',
      durationMs: ver.durationMs,
      diagnostic:
        ver.stderr?.trim() ||
        'semgrep binary not installed in worker environment. Install semgrep or enable Docker scanner image.',
      findings: [],
    };
  }

  const version = versionOutput || 'unknown';
  const execRes = await runScannerCommand(
    'semgrep',
    [
      '--json',
      '--config',
      'auto',
      '--no-git-ignore',
      '--quiet',
      '--disable-version-check',
      '--timeout=5',
      '--timeout-threshold=3',
      ctx.sourceDir,
    ],
    { timeoutMs },
  );

  const registryError =
    !execRes.timedOut &&
    execRes.exitCode !== 0 &&
    REGISTRY_FAILURE_PATTERN.test(`${execRes.stderr}\n${execRes.stdout.slice(0, 500)}`);

  // A timeout or a registry/network failure must not silently drop Semgrep coverage.
  // Retry once with the pinned offline security ruleset bundled in the worker image.
  if ((execRes.timedOut || registryError) && (await hasOfflineRules())) {
    const fallbackTimeoutMs = Math.max(120_000, Math.min(timeoutMs - execRes.durationMs, 180_000));
    const fallback = await runScannerCommand(
      'semgrep',
      [
        '--json',
        '--config',
        OFFLINE_RULES_DIR,
        '--no-git-ignore',
        '--quiet',
        '--metrics=off',
        '--disable-version-check',
        '--timeout=5',
        '--timeout-threshold=3',
        ctx.sourceDir,
      ],
      { timeoutMs: fallbackTimeoutMs },
    );
    const totalDurationMs = execRes.durationMs + fallback.durationMs;

    if (!fallback.timedOut && fallback.exitCode === 0) {
      const reason = execRes.timedOut
        ? `the registry ruleset timed out after ${execRes.durationMs}ms`
        : `the registry ruleset could not be loaded`;
      const result = parseSemgrepResults(
        fallback,
        version,
        ctx.sourceDir,
        `Completed with bundled offline Semgrep rules because ${reason}.`,
        totalDurationMs,
      );
      if (result.status === 'COMPLETED') return result;
    }

    if (fallback.timedOut) {
      return {
        scannerName: 'semgrep',
        scannerVersion: version,
        status: 'TIMED_OUT',
        durationMs: totalDurationMs,
        diagnostic: `Semgrep execution exceeded configured timeout even with bundled offline rules (${timeoutMs}ms primary, ${fallbackTimeoutMs}ms fallback). Retry the scan or reduce repository size.`,
        findings: [],
      };
    }
  }

  if (execRes.timedOut) {
    return {
      scannerName: 'semgrep',
      scannerVersion: version,
      status: 'TIMED_OUT',
      durationMs: execRes.durationMs,
      diagnostic: `Semgrep execution exceeded configured timeout (${timeoutMs}ms). Retry the scan or reduce repository size.`,
      findings: [],
    };
  }

  // Never report COMPLETED on a non-zero exit with no valid JSON payload.
  if (execRes.exitCode !== 0 && !execRes.stdout.trim().startsWith('{')) {
    return {
      scannerName: 'semgrep',
      scannerVersion: version,
      status: 'FAILED',
      durationMs: execRes.durationMs,
      diagnostic: `Semgrep exited with code ${execRes.exitCode}: ${execRes.stderr.trim().slice(0, 400) || 'no diagnostic output'}`,
      findings: [],
    };
  }

  return parseSemgrepResults(execRes, version, ctx.sourceDir);
}
