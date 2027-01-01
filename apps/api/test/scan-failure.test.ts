import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  scan: { findFirst: vi.fn(), create: vi.fn() },
  project: { findFirst: vi.fn() },
}));

const queueMock = vi.hoisted(() => ({
  enqueueScan: vi.fn(async () => ({ queued: true, jobId: 'job-1' })),
}));

vi.mock('@prooflayer/database', () => ({ prisma: prismaMock, Prisma: {} }));

import { ScansController } from '../src/modules/scans/scans.controller.js';

const req = { auth: { organizationId: 'org-1', userId: 'user-1' } } as never;

function controller() {
  return new ScansController(
    queueMock as never,
    { log: vi.fn() } as never,
    {
      resolveAccessToken: vi.fn(),
      resolveAccessTokenForRepository: vi.fn(async () => {
        throw new ForbiddenException('no matching installation');
      }),
      translateApiError: vi.fn(),
    } as never,
  );
}

describe('scan failure details and retry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exposes structured failure guidance on failed scans', async () => {
    prismaMock.scan.findFirst.mockResolvedValue({
      id: 'scan-failed',
      status: 'FAILED',
      failedStage: 'PREPARING',
      errorMessage: 'Git command timed out after 60000ms',
      project: { id: 'p1', name: 'Demo', repositoryUrl: null, liveUrl: null, detectedStack: null },
      target: null,
      assessments: [],
      scannerExecutions: [],
      occurrences: [],
    });

    const result = await controller().getOne(req, 'scan-failed');
    expect(result.failure).toEqual(
      expect.objectContaining({
        category: 'network',
        retryable: true,
        headline: expect.stringContaining('Connection'),
      }),
    );
    expect(result.failure?.reason).toContain('Git command timed out after 60000ms');
  });

  it('rejects retry on fully covered completed scans and cross-tenant scans', async () => {
    prismaMock.scan.findFirst.mockResolvedValue({
      id: 'scan-done',
      status: 'COMPLETED',
      sourceType: 'GITHUB',
      scannerExecutions: [{ status: 'COMPLETED', diagnostic: null }],
    });
    await expect(controller().retry(req, 'scan-done')).rejects.toThrow(BadRequestException);

    prismaMock.scan.findFirst.mockResolvedValue(null);
    await expect(controller().retry(req, 'other-org-scan')).rejects.toThrow(NotFoundException);
  });

  it('asks users to re-upload when retrying a ZIP scan whose artifact was deleted', async () => {
    prismaMock.scan.findFirst.mockResolvedValue({
      id: 'scan-zip',
      status: 'FAILED',
      sourceType: 'ZIP_UPLOAD',
      projectId: 'p1',
      scannerExecutions: [],
    });
    await expect(controller().retry(req, 'scan-zip')).rejects.toThrow(/upload the ZIP again/i);
  });

  it('creates a new queued scan when retrying a failed GitHub scan', async () => {
    prismaMock.scan.findFirst.mockResolvedValueOnce({
      id: 'scan-failed',
      status: 'FAILED',
      sourceType: 'GITHUB',
      projectId: 'p1',
      repositoryUrl: 'https://github.com/example/repo',
      branch: 'main',
      installationId: null,
      scannerExecutions: [],
    });
    prismaMock.project.findFirst.mockResolvedValue({ id: 'p1', defaultBranch: 'main', repositoryUrl: null });
    prismaMock.scan.create.mockResolvedValue({ id: 'scan-retry' });

    const result = await controller().retry(req, 'scan-failed');

    expect(prismaMock.scan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          projectId: 'p1',
          sourceType: 'GITHUB',
          status: 'QUEUED',
          branch: 'main',
          repositoryUrl: 'https://github.com/example/repo',
        }),
      }),
    );
    expect(queueMock.enqueueScan).toHaveBeenCalledWith(
      expect.objectContaining({ scanId: 'scan-retry', kind: 'source' }),
    );
    expect(result.scan.id).toBe('scan-retry');
  });

  it('allows retrying a completed scan with degraded scanner coverage', async () => {
    prismaMock.scan.findFirst.mockResolvedValueOnce({
      id: 'scan-partial',
      status: 'COMPLETED',
      sourceType: 'GITHUB',
      projectId: 'p1',
      repositoryUrl: 'https://github.com/example/repo',
      branch: 'main',
      installationId: null,
      scannerExecutions: [
        { status: 'COMPLETED', diagnostic: null },
        { status: 'TIMED_OUT', diagnostic: 'Semgrep execution exceeded configured timeout' },
      ],
    });
    prismaMock.project.findFirst.mockResolvedValue({ id: 'p1', defaultBranch: 'main', repositoryUrl: null });
    prismaMock.scan.create.mockResolvedValue({ id: 'scan-retry-partial' });

    const result = await controller().retry(req, 'scan-partial');
    expect(result.scan.id).toBe('scan-retry-partial');
    expect(queueMock.enqueueScan).toHaveBeenCalledWith(
      expect.objectContaining({ scanId: 'scan-retry-partial', kind: 'source' }),
    );
  });
});
