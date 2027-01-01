import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { UnsafeArchiveError } from '@prooflayer/scanner-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const validateZipBufferMock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('@prooflayer/scanner-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@prooflayer/scanner-core')>()),
  validateZipBuffer: validateZipBufferMock,
}));

const prismaMock = vi.hoisted(() => ({
  project: { findFirst: vi.fn(async () => ({ id: 'proj-1', organizationId: 'org-1', defaultBranch: 'main' })) },
  scan: { create: vi.fn(async ({ data }: { data: unknown }) => ({ id: 'scan-1', ...data })) },
}));

const queueMock = vi.hoisted(() => ({
  enqueueScan: vi.fn(async () => ({ queued: true, jobId: 'job-1' })),
}));

vi.mock('@prooflayer/database', () => ({ prisma: prismaMock, Prisma: {} }));

import { UploadsController } from '../src/modules/uploads/uploads.controller.js';
import { ScansController } from '../src/modules/scans/scans.controller.js';

function authReq(organizationId = 'org-1'): never {
  return {
    auth: {
      userId: 'user-1',
      email: 'dev@example.com',
      name: 'Dev',
      organizationId,
      role: 'OWNER',
      authMethod: 'jwt',
    },
    headers: {},
  } as never;
}

function uploadedFile(buffer = Buffer.from('PK\x03\x04rest')): never {
  return {
    buffer,
    size: buffer.length,
    originalname: 'app.zip',
    mimetype: 'application/zip',
    fieldname: 'file',
    encoding: '7bit',
  } as never;
}

describe('ZIP upload safety', () => {
  const storage = { putArtifact: vi.fn(async () => ({ backend: 's3', key: 'k' })) };
  const audit = {
    log: vi.fn(async () => undefined),
  };
  const controller = new UploadsController(storage as never, audit as never);
  const scans = new ScansController(queueMock as never, audit as never, {} as never);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects non-ZIP uploads before storage', async () => {
    await expect(controller.uploadZip(authReq(), uploadedFile(Buffer.from('not-a-zip')))).rejects.toThrow(
      BadRequestException,
    );
    expect(storage.putArtifact).not.toHaveBeenCalled();
  });

  it('rejects archives failing structural validation before storage', async () => {
    validateZipBufferMock.mockRejectedValueOnce(new UnsafeArchiveError('Blocked symbolic link in archive: link'));
    await expect(controller.uploadZip(authReq(), uploadedFile())).rejects.toThrow(/symbolic link/);
    expect(storage.putArtifact).not.toHaveBeenCalled();
  });

  it('stores validated archives under a tenant-scoped generated key', async () => {
    const res = await controller.uploadZip(authReq(), uploadedFile());
    expect(validateZipBufferMock).toHaveBeenCalledTimes(1);
    expect(res.artifactKey).toMatch(/^uploads\/org-1\/\d{10,16}-[0-9a-f]{12}\.zip$/);
    expect(storage.putArtifact).toHaveBeenCalledWith(res.artifactKey, expect.any(Buffer), 'application/zip');
  });

  it('rejects cross-tenant and traversal artifactKeys when starting a scan', async () => {
    const body = { projectId: 'proj-1', sourceType: 'ZIP_UPLOAD' as const, enableAiEnrichment: false };
    await expect(
      scans.triggerSourceScan(
        authReq('org-1'),
        { ...body, artifactKey: 'uploads/org-2/1767240000000-abcdef123456.zip' },
      ),
    ).rejects.toThrow(/Invalid archive artifact/);
    await expect(
      scans.triggerSourceScan(authReq('org-1'), { ...body, artifactKey: '../../etc/passwd' }),
    ).rejects.toThrow(/Invalid archive artifact/);
    expect(prismaMock.scan.create).not.toHaveBeenCalled();
  });

  it('accepts a valid tenant-owned artifactKey', async () => {
    await scans.triggerSourceScan(authReq('org-1'), {
      projectId: 'proj-1',
      sourceType: 'ZIP_UPLOAD',
      artifactKey: 'uploads/org-1/1767240000000-abcdef123456.zip',
      enableAiEnrichment: false,
    });
    expect(prismaMock.scan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          artifactKey: 'uploads/org-1/1767240000000-abcdef123456.zip',
          sourceType: 'ZIP_UPLOAD',
        }),
      }),
    );
  });
});
