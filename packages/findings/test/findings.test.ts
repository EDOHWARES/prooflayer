import { describe, expect, it } from 'vitest';
import { compareScanSnapshots, deduplicateNormalizedFindings, normalizeFinding } from '../src/index.js';

describe('@prooflayer/findings', () => {
  it('computes deterministic fingerprints and redacts secrets', () => {
    const f1 = normalizeFinding({
      scannerSource: 'gitleaks',
      scannerVersion: '8.18.0',
      ruleId: 'aws-access-key',
      title: 'Hardcoded AWS Key',
      description: 'AWS access key committed in source.',
      severity: 'CRITICAL',
      confidence: 'HIGH',
      classification: 'CONFIRMED_VULNERABILITY',
      category: 'SECRETS_ENV',
      filePath: 'src/config.ts',
      lineStart: 12,
      evidence: 'Key AKIAIOSFODNN7EXAMPLE found in src/config.ts',
      codeSnippet: 'const key = "AKIAIOSFODNN7EXAMPLE";',
      technicalImpact: 'Unauthorized AWS API access.',
      defaultRemediation: 'Rotate key and move to environment variables.',
      verificationSteps: ['Rotate IAM key', 'Rescan repository'],
      anchorToken: 'const key',
    });

    expect(f1.fingerprint).toHaveLength(32);
    expect(f1.evidenceRedacted).toContain('[REDACTED_AWS_KEY]');
    expect(f1.codeSnippetRedacted).toContain('[REDACTED_AWS_KEY]');

    const dup = deduplicateNormalizedFindings([f1, { ...f1, severity: 'HIGH' }]);
    expect(dup).toHaveLength(1);
    expect(dup[0]?.severity).toBe('CRITICAL');
  });

  it('compares baseline and current scan snapshots', () => {
    const diff = compareScanSnapshots(
      [
        { issueId: '1', fingerprint: 'fp-a', title: 'SQLi', severity: 'CRITICAL', status: 'OPEN', category: 'DATABASE_SECURITY' },
        { issueId: '2', fingerprint: 'fp-b', title: 'Missing CSP', severity: 'MEDIUM', status: 'OPEN', category: 'LIVE_HEADERS_COOKIES' },
      ],
      [
        { issueId: '2', fingerprint: 'fp-b', title: 'Missing CSP', severity: 'LOW', status: 'OPEN', category: 'LIVE_HEADERS_COOKIES' },
        { issueId: '3', fingerprint: 'fp-c', title: 'XSS', severity: 'HIGH', status: 'OPEN', category: 'API_SECURITY' },
      ],
    );

    expect(diff.newIssues.map((i) => i.fingerprint)).toEqual(['fp-c']);
    expect(diff.resolvedIssues.map((i) => i.fingerprint)).toEqual(['fp-a']);
    expect(diff.persistentIssues.map((i) => i.fingerprint)).toEqual(['fp-b']);
    expect(diff.severityChanges).toHaveLength(1);
    expect(diff.severityChanges[0]?.previousSeverity).toBe('MEDIUM');
    expect(diff.severityChanges[0]?.currentSeverity).toBe('LOW');
  });
});

