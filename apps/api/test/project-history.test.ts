import 'reflect-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  project: { findFirst: vi.fn() },
  scan: { findMany: vi.fn() },
  securityIssue: { groupBy: vi.fn() },
}));

vi.mock('@prooflayer/database', () => ({ prisma: prismaMock, Prisma: {} }));

import { ProjectsController } from '../src/modules/projects/projects.controller.js';

const req = { auth: { organizationId: 'org-1', userId: 'user-1' } } as never;

function makeScan(overrides: {
  id: string;
  createdAt: string;
  postureScore: number | null;
  postureGrade: string;
  fingerprints: Array<{ issueId: string; fingerprint: string; severity: string; title: string }>;
  verifiedFixedOnRescan?: number;
}) {
  return {
    id: overrides.id,
    createdAt: new Date(overrides.createdAt),
    completedAt: new Date(overrides.createdAt),
    sourceType: 'ZIP_UPLOAD',
    assessmentType: 'SOURCE_CODE',
    branch: 'main',
    commitSha: null,
    postureScore: overrides.postureScore,
    postureGrade: overrides.postureGrade,
    warnings: [],
    aiSummary: { verifiedFixedOnRescan: overrides.verifiedFixedOnRescan ?? 0 },
    occurrences: overrides.fingerprints.map((f) => ({
      severity: f.severity,
      issue: {
        id: f.issueId,
        fingerprint: f.fingerprint,
        title: f.title,
        severity: f.severity,
        status: 'OPEN',
        category: 'SECRETS_ENV',
      },
    })),
  };
}

describe('per-project security history', () => {
  const controller = new ProjectsController({ log: vi.fn() } as never);

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.project.findFirst.mockResolvedValue({
      id: 'proj-1',
      name: 'API Service',
      repositoryUrl: null,
      defaultBranch: 'main',
      detectedStack: null,
    });
    prismaMock.securityIssue.groupBy.mockResolvedValue([
      { status: 'VERIFIED_FIXED', _count: { _all: 2 } },
      { status: 'FIXED_PENDING_VERIFICATION', _count: { _all: 1 } },
      { status: 'OPEN', _count: { _all: 3 } },
    ]);
  });

  it('returns chronological score deltas, resolved/new counts, and verification status for one project', async () => {
    prismaMock.scan.findMany.mockResolvedValue([
      makeScan({
        id: 'scan-1',
        createdAt: '2027-01-01T10:00:00Z',
        postureScore: 60,
        postureGrade: 'D',
        fingerprints: [
          { issueId: 'iss-1', fingerprint: 'fp-1', severity: 'CRITICAL', title: 'Hardcoded secret' },
          { issueId: 'iss-2', fingerprint: 'fp-2', severity: 'HIGH', title: 'SQL injection' },
        ],
      }),
      makeScan({
        id: 'scan-2',
        createdAt: '2027-01-01T11:00:00Z',
        postureScore: 82,
        postureGrade: 'B',
        fingerprints: [{ issueId: 'iss-2', fingerprint: 'fp-2', severity: 'HIGH', title: 'SQL injection' }],
        verifiedFixedOnRescan: 1,
      }),
    ]);

    const result = await controller.securityHistory(req, 'proj-1');

    expect(prismaMock.project.findFirst).toHaveBeenCalledWith({
      where: { id: 'proj-1', organizationId: 'org-1' },
      select: expect.objectContaining({ id: true, name: true }),
    });
    expect(prismaMock.scan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: 'proj-1', status: 'COMPLETED' } }),
    );

    expect(result.summary).toEqual(
      expect.objectContaining({
        completedScans: 2,
        baselineScore: 60,
        latestScore: 82,
        bestScore: 82,
        scoreChangeFromBaseline: 22,
        verifiedFixedIssues: 2,
        pendingVerificationIssues: 1,
        activeIssues: 4,
        totalResolvedAcrossScans: 1,
        needsRescan: true,
      }),
    );

    // Newest first for display, with delta against the previous scan
    expect(result.timeline.map((t) => t.id)).toEqual(['scan-2', 'scan-1']);
    expect(result.timeline[0]).toEqual(
      expect.objectContaining({
        scoreDeltaFromPrevious: 22,
        scoreDeltaFromBaseline: 22,
        findingsCount: 1,
        newIssues: 0,
        resolvedIssues: 1,
        persistentIssues: 1,
        verifiedFixedOnRescan: 1,
      }),
    );
    expect(result.timeline[1]).toEqual(
      expect.objectContaining({ scoreDeltaFromPrevious: null, findingsCount: 2 }),
    );
  });

  it('scopes history to the caller organization', async () => {
    prismaMock.project.findFirst.mockResolvedValue(null);
    await expect(controller.securityHistory(req, 'other-org-project')).rejects.toThrow('Project not found');
    expect(prismaMock.scan.findMany).not.toHaveBeenCalled();
  });
});
