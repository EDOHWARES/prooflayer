import { createHash } from 'node:crypto';
import {
  Confidence,
  FindingCategory,
  FindingClassification,
  FindingStatus,
  Severity,
  redactSecrets,
} from '@prooflayer/shared';

export interface RawScannerFinding {
  scannerSource: string;
  scannerVersion: string;
  ruleId: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: Confidence;
  classification: FindingClassification;
  category: FindingCategory;
  filePath?: string;
  lineStart?: number;
  lineEnd?: number;
  url?: string;
  endpoint?: string;
  httpMethod?: string;
  cweId?: string;
  owaspCategory?: string;
  evidence: string;
  codeSnippet?: string;
  technicalImpact: string;
  defaultRemediation: string;
  verificationSteps: string[];
  anchorToken?: string;
}

export interface NormalizedFinding extends RawScannerFinding {
  fingerprint: string;
  evidenceRedacted: string;
  codeSnippetRedacted?: string;
}

export function computeFindingFingerprint(input: {
  scannerSource: string;
  ruleId: string;
  category: FindingCategory;
  filePath?: string;
  endpoint?: string;
  url?: string;
  anchorToken?: string;
  lineStart?: number;
}): string {
  const normalizedLocation = input.filePath
    ? input.filePath.replace(/\\/g, '/').replace(/^\/+/, '')
    : input.endpoint || input.url || 'global';

  const anchor = input.anchorToken
    ? input.anchorToken.trim().slice(0, 120)
    : input.lineStart !== undefined
      ? `L${Math.floor(input.lineStart / 5) * 5}`
      : 'no-line';

  const canonical = [
    input.category,
    input.ruleId.toLowerCase(),
    normalizedLocation.toLowerCase(),
    anchor,
  ].join('::');

  return createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}

export function normalizeFinding(raw: RawScannerFinding): NormalizedFinding {
  const fingerprint = computeFindingFingerprint({
    scannerSource: raw.scannerSource,
    ruleId: raw.ruleId,
    category: raw.category,
    filePath: raw.filePath,
    endpoint: raw.endpoint,
    url: raw.url,
    anchorToken: raw.anchorToken,
    lineStart: raw.lineStart,
  });

  return {
    ...raw,
    fingerprint,
    evidenceRedacted: redactSecrets(raw.evidence),
    codeSnippetRedacted: raw.codeSnippet ? redactSecrets(raw.codeSnippet) : undefined,
  };
}

export function deduplicateNormalizedFindings(findings: NormalizedFinding[]): NormalizedFinding[] {
  const byFingerprint = new Map<string, NormalizedFinding>();
  const severityRank: Record<Severity, number> = {
    CRITICAL: 5,
    HIGH: 4,
    MEDIUM: 3,
    LOW: 2,
    INFO: 1,
  };

  for (const item of findings) {
    const existing = byFingerprint.get(item.fingerprint);
    if (!existing) {
      byFingerprint.set(item.fingerprint, item);
      continue;
    }
    if (severityRank[item.severity] > severityRank[existing.severity]) {
      byFingerprint.set(item.fingerprint, item);
    }
  }
  return Array.from(byFingerprint.values());
}

export interface ScanIssueSnapshot {
  issueId: string;
  fingerprint: string;
  title: string;
  severity: Severity;
  status: FindingStatus;
  category: FindingCategory;
}

export interface ScanComparisonResult {
  newIssues: ScanIssueSnapshot[];
  resolvedIssues: ScanIssueSnapshot[];
  persistentIssues: ScanIssueSnapshot[];
  severityChanges: Array<{
    issueId: string;
    fingerprint: string;
    title: string;
    previousSeverity: Severity;
    currentSeverity: Severity;
  }>;
}

export function compareScanSnapshots(
  baseline: ScanIssueSnapshot[],
  current: ScanIssueSnapshot[],
): ScanComparisonResult {
  const baselineMap = new Map(baseline.map((i) => [i.fingerprint, i]));
  const currentMap = new Map(current.map((i) => [i.fingerprint, i]));

  const newIssues: ScanIssueSnapshot[] = [];
  const resolvedIssues: ScanIssueSnapshot[] = [];
  const persistentIssues: ScanIssueSnapshot[] = [];
  const severityChanges: ScanComparisonResult['severityChanges'] = [];

  for (const item of current) {
    const prev = baselineMap.get(item.fingerprint);
    if (!prev) {
      newIssues.push(item);
    } else {
      persistentIssues.push(item);
      if (prev.severity !== item.severity) {
        severityChanges.push({
          issueId: item.issueId,
          fingerprint: item.fingerprint,
          title: item.title,
          previousSeverity: prev.severity,
          currentSeverity: item.severity,
        });
      }
    }
  }

  for (const prev of baseline) {
    if (!currentMap.has(prev.fingerprint)) {
      resolvedIssues.push(prev);
    }
  }

  return { newIssues, resolvedIssues, persistentIssues, severityChanges };
}

