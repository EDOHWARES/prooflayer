import { normalizeFinding } from '@prooflayer/findings';
import { runScannerCommand } from '../exec.js';
import { ScannerRunResult, SourceScannerContext } from '../types.js';

interface GitleaksFindingItem {
  RuleID: string;
  Description: string;
  File: string;
  StartLine: number;
  EndLine: number;
  Match?: string;
  Entropy?: number;
}

export async function runGitleaksAdapter(ctx: SourceScannerContext): Promise<ScannerRunResult> {
  const ver = await runScannerCommand('gitleaks', ['version'], { timeoutMs: 10_000 });
  if (!ver.found || ver.exitCode !== 0) {
    return {
      scannerName: 'gitleaks',
      scannerVersion: null,
      status: 'UNAVAILABLE',
      durationMs: ver.durationMs,
      diagnostic: 'gitleaks binary not installed in worker environment. Install gitleaks or enable Docker scanner image.',
      findings: [],
    };
  }

  const version = ver.stdout.trim() || 'unknown';
  const timeoutMs = ctx.timeoutMs ?? 300_000;
  const execRes = await runScannerCommand(
    'gitleaks',
    ['detect', '--source', ctx.sourceDir, '--no-git', '--report-format', 'json', '--report-path', '-', '--exit-code', '0'],
    { timeoutMs },
  );

  if (execRes.timedOut) {
    return {
      scannerName: 'gitleaks',
      scannerVersion: version,
      status: 'TIMED_OUT',
      durationMs: execRes.durationMs,
      diagnostic: `Gitleaks execution exceeded configured timeout (${timeoutMs}ms).`,
      findings: [],
    };
  }

  try {
    const trimmed = execRes.stdout.trim();
    const items = trimmed ? (JSON.parse(trimmed) as GitleaksFindingItem[]) : [];
    const findings = items.map((item) => {
      const relPath = item.File.startsWith(ctx.sourceDir)
        ? item.File.slice(ctx.sourceDir.length).replace(/^\/+/, '')
        : item.File;

      return normalizeFinding({
        scannerSource: 'gitleaks',
        scannerVersion: version,
        ruleId: item.RuleID,
        title: `Exposed Secret: ${item.Description || item.RuleID}`,
        description: `Gitleaks detected a potential credential matching rule "${item.RuleID}" in ${relPath}.`,
        severity: 'CRITICAL',
        confidence: 'HIGH',
        classification: 'CONFIRMED_VULNERABILITY',
        category: 'SECRETS_ENV',
        filePath: relPath,
        lineStart: item.StartLine,
        lineEnd: item.EndLine,
        cweId: 'CWE-798',
        owaspCategory: 'A07:2021-Identification and Authentication Failures',
        evidence: `Rule ${item.RuleID} matched at ${relPath}:${item.StartLine}`,
        codeSnippet: item.Match,
        technicalImpact: 'Exposed credentials in source code allow unauthorized access to external services or infrastructure.',
        defaultRemediation: 'Immediately revoke and rotate the exposed credential, remove it from source, and inject via secrets manager or environment variables.',
        verificationSteps: ['Revoke/rotate credential at provider', 'Remove literal secret from file', 'Re-run scan to confirm absence'],
        anchorToken: item.RuleID,
      });
    });

    return {
      scannerName: 'gitleaks',
      scannerVersion: version,
      status: 'COMPLETED',
      durationMs: execRes.durationMs,
      findings,
    };
  } catch (err) {
    return {
      scannerName: 'gitleaks',
      scannerVersion: version,
      status: 'FAILED',
      durationMs: execRes.durationMs,
      diagnostic: `Failed to parse Gitleaks JSON output: ${err instanceof Error ? err.message : String(err)}`,
      findings: [],
    };
  }
}

