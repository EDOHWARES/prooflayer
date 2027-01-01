import { normalizeFinding } from '@prooflayer/findings';
import { FindingCategory, Severity } from '@prooflayer/shared';
import { runScannerCommand } from '../exec.js';
import { ScannerRunResult, SourceScannerContext } from '../types.js';

interface TrivyOutput {
  Results?: Array<{
    Target: string;
    Class?: string;
    Vulnerabilities?: Array<{
      VulnerabilityID: string;
      PkgName: string;
      InstalledVersion: string;
      FixedVersion?: string;
      Title?: string;
      Description?: string;
      Severity?: string;
    }>;
    Misconfigurations?: Array<{
      ID: string;
      Title: string;
      Description?: string;
      Severity?: string;
      Resolution?: string;
    }>;
  }>;
}

function mapTrivySeverity(sev?: string): Severity {
  switch ((sev ?? '').toUpperCase()) {
    case 'CRITICAL':
      return 'CRITICAL';
    case 'HIGH':
      return 'HIGH';
    case 'MEDIUM':
      return 'MEDIUM';
    case 'LOW':
      return 'LOW';
    default:
      return 'INFO';
  }
}

export async function runTrivyAdapter(ctx: SourceScannerContext): Promise<ScannerRunResult> {
  const ver = await runScannerCommand('trivy', ['--version'], { timeoutMs: 10_000 });
  if (!ver.found || ver.exitCode !== 0) {
    return {
      scannerName: 'trivy',
      scannerVersion: null,
      status: 'UNAVAILABLE',
      durationMs: ver.durationMs,
      diagnostic: 'trivy binary not installed in worker environment. Install trivy or enable Docker scanner image.',
      findings: [],
    };
  }

  const version = ver.stdout.split('\n')[0]?.trim() || 'unknown';
  const timeoutMs = ctx.timeoutMs ?? 300_000;
  const execRes = await runScannerCommand(
    'trivy',
    ['fs', '--format', 'json', '--quiet', '--scanners', 'vuln,misconfig', ctx.sourceDir],
    { timeoutMs },
  );

  if (execRes.timedOut) {
    return {
      scannerName: 'trivy',
      scannerVersion: version,
      status: 'TIMED_OUT',
      durationMs: execRes.durationMs,
      diagnostic: `Trivy execution exceeded configured timeout (${timeoutMs}ms).`,
      findings: [],
    };
  }

  try {
    const parsed = JSON.parse(execRes.stdout || '{}') as TrivyOutput;
    const findings = [];

    for (const res of parsed.Results ?? []) {
      const target = res.Target;
      for (const v of res.Vulnerabilities ?? []) {
        findings.push(
          normalizeFinding({
            scannerSource: 'trivy',
            scannerVersion: version,
            ruleId: v.VulnerabilityID,
            title: `${v.VulnerabilityID}: ${v.PkgName}@${v.InstalledVersion}`,
            description: v.Title || v.Description || `Vulnerability ${v.VulnerabilityID} in ${v.PkgName}`,
            severity: mapTrivySeverity(v.Severity),
            confidence: 'HIGH',
            classification: 'CONFIRMED_VULNERABILITY',
            category: 'DEPENDENCIES',
            filePath: target,
            owaspCategory: 'A06:2021-Vulnerable and Outdated Components',
            evidence: `Package ${v.PkgName} (${v.InstalledVersion}) -> fixed in ${v.FixedVersion || 'upstream patch pending'}`,
            technicalImpact: v.Description || 'Known dependency vulnerability reported by Trivy.',
            defaultRemediation: v.FixedVersion
              ? `Upgrade ${v.PkgName} to version ${v.FixedVersion} or later.`
              : `Review ${v.PkgName} advisory ${v.VulnerabilityID} and apply mitigations.`,
            verificationSteps: ['Update dependency version', 'Run Trivy / Prooflayer rescan'],
            anchorToken: `${v.PkgName}:${v.VulnerabilityID}`,
          }),
        );
      }

      for (const m of res.Misconfigurations ?? []) {
        const category: FindingCategory = 'INFRA_CONFIG';
        findings.push(
          normalizeFinding({
            scannerSource: 'trivy',
            scannerVersion: version,
            ruleId: m.ID,
            title: `Infrastructure Misconfiguration: ${m.Title}`,
            description: m.Description || m.Title,
            severity: mapTrivySeverity(m.Severity),
            confidence: 'HIGH',
            classification: 'CONFIRMED_VULNERABILITY',
            category,
            filePath: target,
            owaspCategory: 'A05:2021-Security Misconfiguration',
            evidence: `Trivy misconfiguration check ${m.ID} failed on ${target}`,
            technicalImpact: m.Description || 'Insecure container or IaC configuration.',
            defaultRemediation: m.Resolution || 'Apply least-privilege and secure defaults in infrastructure config.',
            verificationSteps: ['Update Dockerfile or IaC manifest', 'Rescan with Prooflayer'],
            anchorToken: m.ID,
          }),
        );
      }
    }

    return {
      scannerName: 'trivy',
      scannerVersion: version,
      status: 'COMPLETED',
      durationMs: execRes.durationMs,
      findings,
    };
  } catch (err) {
    return {
      scannerName: 'trivy',
      scannerVersion: version,
      status: 'FAILED',
      durationMs: execRes.durationMs,
      diagnostic: `Failed to parse Trivy output: ${err instanceof Error ? err.message : String(err)}`,
      findings: [],
    };
  }
}

