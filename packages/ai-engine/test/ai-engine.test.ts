import { describe, expect, it } from 'vitest';
import { normalizeFinding } from '@prooflayer/findings';
import { generateRemediationGuidance } from '../src/index.js';

describe('@prooflayer/ai-engine', () => {
  it('provides deterministic grounded remediation when AI credentials are unconfigured', async () => {
    const finding = normalizeFinding({
      scannerSource: 'prooflayer-static',
      scannerVersion: '1.0.0',
      ruleId: 'pl-db-raw-sql-interpolation',
      title: 'Dynamic SQL String Interpolation',
      description: 'SQL query interpolates variable.',
      severity: 'CRITICAL',
      confidence: 'HIGH',
      classification: 'POTENTIAL_VULNERABILITY',
      category: 'DATABASE_SECURITY',
      filePath: 'src/users.ts',
      lineStart: 10,
      cweId: 'CWE-89',
      evidence: 'Matched at src/users.ts:10',
      technicalImpact: 'SQL injection allows unauthorized database reads.',
      defaultRemediation: 'Use parameterized queries.',
      verificationSteps: ['Replace interpolation', 'Rescan'],
    });

    const result = await generateRemediationGuidance(finding, {});
    expect(result.isDeterministicFallback).toBe(true);
    expect(result.provider).toBe('prooflayer-deterministic');
    expect(result.output.remediationSteps.length).toBeGreaterThan(0);
    expect(result.output.references[0]).toContain('cwe.mitre.org/data/definitions/89.html');
  });
});

