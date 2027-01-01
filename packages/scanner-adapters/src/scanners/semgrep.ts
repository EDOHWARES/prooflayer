import { normalizeFinding } from '@prooflayer/findings';
import { Confidence, FindingCategory, Severity } from '@prooflayer/shared';
import { runScannerCommand } from '../exec.js';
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

export async function runSemgrepAdapter(ctx: SourceScannerContext): Promise<ScannerRunResult> {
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
    ['--json', '--config', 'auto', '--no-git-ignore', '--quiet', ctx.sourceDir],
    { timeoutMs: ctx.timeoutMs ?? 90_000 },
  );

  if (execRes.timedOut) {
    return {
      scannerName: 'semgrep',
      scannerVersion: version,
      status: 'TIMED_OUT',
      durationMs: execRes.durationMs,
      diagnostic: 'Semgrep execution exceeded configured timeout.',
      findings: [],
    };
  }

  try {
    const parsed = JSON.parse(execRes.stdout || '{}') as { results?: SemgrepResultItem[] };
    const findings = (parsed.results ?? []).map((item) => {
      const relPath = item.path.startsWith(ctx.sourceDir)
        ? item.path.slice(ctx.sourceDir.length).replace(/^\/+/, '')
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
        category: mapSemgrepCategory(item.check_id, item.extra?.metadata?.category),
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
      durationMs: execRes.durationMs,
      findings,
    };
  } catch (err) {
    return {
      scannerName: 'semgrep',
      scannerVersion: version,
      status: 'FAILED',
      durationMs: execRes.durationMs,
      diagnostic: `Failed to parse Semgrep JSON output: ${err instanceof Error ? err.message : String(err)}`,
      findings: [],
    };
  }
}

