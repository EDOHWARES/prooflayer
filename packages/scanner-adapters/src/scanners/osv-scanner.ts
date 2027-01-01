import { normalizeFinding } from '@prooflayer/findings';
import { Severity } from '@prooflayer/shared';
import { runScannerCommand } from '../exec.js';
import { ScannerRunResult, SourceScannerContext } from '../types.js';

interface OsvJsonOutput {
  results?: Array<{
    source: { path: string; type: string };
    packages?: Array<{
      package: { name: string; version: string; ecosystem: string };
      vulnerabilities?: Array<{
        id: string;
        summary?: string;
        details?: string;
        database_specific?: { severity?: string };
        aliases?: string[];
      }>;
    }>;
  }>;
}

function mapOsvSeverity(raw?: string): Severity {
  switch ((raw ?? '').toUpperCase()) {
    case 'CRITICAL':
      return 'CRITICAL';
    case 'HIGH':
      return 'HIGH';
    case 'MODERATE':
    case 'MEDIUM':
      return 'MEDIUM';
    case 'LOW':
      return 'LOW';
    default:
      return 'MEDIUM';
  }
}

export async function runOsvScannerAdapter(ctx: SourceScannerContext): Promise<ScannerRunResult> {
  const ver = await runScannerCommand('osv-scanner', ['--version'], { timeoutMs: 10_000 });
  if (!ver.found || ver.exitCode !== 0) {
    return {
      scannerName: 'osv-scanner',
      scannerVersion: null,
      status: 'UNAVAILABLE',
      durationMs: ver.durationMs,
      diagnostic: 'osv-scanner binary not installed in worker environment. Install osv-scanner or enable Docker scanner image.',
      findings: [],
    };
  }

  const version = ver.stdout.trim() || 'unknown';
  const timeoutMs = ctx.timeoutMs ?? 300_000;
  const execRes = await runScannerCommand(
    'osv-scanner',
    ['--format', 'json', '-r', ctx.sourceDir],
    { timeoutMs },
  );

  if (execRes.timedOut) {
    return {
      scannerName: 'osv-scanner',
      scannerVersion: version,
      status: 'TIMED_OUT',
      durationMs: execRes.durationMs,
      diagnostic: `OSV-Scanner execution exceeded configured timeout (${timeoutMs}ms).`,
      findings: [],
    };
  }

  try {
    const parsed = JSON.parse(execRes.stdout || '{}') as OsvJsonOutput;
    const findings = [];

    for (const res of parsed.results ?? []) {
      const relPath = res.source.path.startsWith(ctx.sourceDir)
        ? res.source.path.slice(ctx.sourceDir.length).replace(/^\/+/, '')
        : res.source.path;

      for (const pkg of res.packages ?? []) {
        for (const vuln of pkg.vulnerabilities ?? []) {
          const sev = mapOsvSeverity(vuln.database_specific?.severity);
          findings.push(
            normalizeFinding({
              scannerSource: 'osv-scanner',
              scannerVersion: version,
              ruleId: vuln.id,
              title: `Vulnerable Dependency: ${pkg.package.name}@${pkg.package.version} (${vuln.id})`,
              description: vuln.summary ?? vuln.details ?? `Known vulnerability ${vuln.id} affects ${pkg.package.name}.`,
              severity: sev,
              confidence: 'HIGH',
              classification: 'CONFIRMED_VULNERABILITY',
              category: 'DEPENDENCIES',
              filePath: relPath,
              cweId: 'CWE-1395',
              owaspCategory: 'A06:2021-Vulnerable and Outdated Components',
              evidence: `${pkg.package.ecosystem}:${pkg.package.name}@${pkg.package.version} matched advisory ${vuln.id} (${(vuln.aliases ?? []).join(', ')})`,
              technicalImpact: vuln.details ?? 'Vulnerable third-party package may expose the application to known exploits.',
              defaultRemediation: `Upgrade ${pkg.package.name} to a patched release and regenerate your lockfile.`,
              verificationSteps: [`Update ${pkg.package.name} in package manifest`, 'Reinstall lockfile and run Prooflayer rescan'],
              anchorToken: `${pkg.package.name}:${vuln.id}`,
            }),
          );
        }
      }
    }

    return {
      scannerName: 'osv-scanner',
      scannerVersion: version,
      status: 'COMPLETED',
      durationMs: execRes.durationMs,
      findings,
    };
  } catch (err) {
    return {
      scannerName: 'osv-scanner',
      scannerVersion: version,
      status: 'FAILED',
      durationMs: execRes.durationMs,
      diagnostic: `Failed to parse OSV-Scanner output: ${err instanceof Error ? err.message : String(err)}`,
      findings: [],
    };
  }
}

