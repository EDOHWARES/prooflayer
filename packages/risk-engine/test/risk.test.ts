import { describe, expect, it } from 'vitest';
import { calculateSecurityPosture } from '../src/index.js';

describe('@prooflayer/risk-engine', () => {
  it('scores 100 with no active issues and excludes verified fixed issues', () => {
    const result = calculateSecurityPosture([
      { severity: 'CRITICAL', confidence: 'HIGH', status: 'VERIFIED_FIXED' },
      { severity: 'HIGH', confidence: 'HIGH', status: 'FALSE_POSITIVE' },
    ]);
    expect(result.score).toBe(100);
    expect(result.grade).toBe('A');
    expect(result.resolvedOrExcludedCounts.verifiedFixed).toBe(1);
    expect(result.resolvedOrExcludedCounts.falsePositive).toBe(1);
  });

  it('applies transparent weighted penalties for active issues', () => {
    const result = calculateSecurityPosture([
      { severity: 'CRITICAL', confidence: 'HIGH', status: 'OPEN' },
      { severity: 'MEDIUM', confidence: 'MEDIUM', status: 'IN_PROGRESS' },
    ]);
    expect(result.penalties.CRITICAL).toBe(22);
    expect(result.penalties.MEDIUM).toBe(4);
    expect(result.score).toBe(74);
    expect(result.grade).toBe('C');
  });
});

