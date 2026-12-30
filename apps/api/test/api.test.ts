import 'reflect-metadata';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RegisterSchema } from '@prooflayer/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  apiCredential: { findUnique: vi.fn(), update: vi.fn() },
  membership: { findUnique: vi.fn() },
  $queryRaw: vi.fn(),
}));

const queueMock = vi.hoisted(() => ({
  add: vi.fn(async () => ({ id: 'job-1' })),
  client: Promise.resolve({ ping: vi.fn(async () => 'PONG') }),
  close: vi.fn(async () => undefined),
}));

vi.mock('@prooflayer/database', () => ({ prisma: prismaMock, Prisma: {} }));
vi.mock('bullmq', () => ({ Queue: vi.fn(() => queueMock) }));

import { decryptSensitiveString, encryptSensitiveString, generateApiKeyToken, hashPassword, sha256Hex, verifyPassword } from '../src/common/crypto.js';
import { AuthGuard, RequireRoles, RolesGuard } from '../src/common/auth.guard.js';
import { QueueService } from '../src/common/queue.service.js';
import { ZodValidationPipe } from '../src/common/zod.pipe.js';
import { HealthController } from '../src/modules/health/health.controller.js';

function executionContext(req: Record<string, unknown>) {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as never;
}

describe('Prooflayer API common security primitives', () => {
  it('hashes and verifies passwords with a per-user salt', () => {
    const first = hashPassword('CorrectHorseBattery#2026');
    const second = hashPassword('CorrectHorseBattery#2026');
    expect(first).not.toBe(second);
    expect(verifyPassword('CorrectHorseBattery#2026', first)).toBe(true);
    expect(verifyPassword('wrong-password', first)).toBe(false);
    expect(verifyPassword('anything', 'malformed')).toBe(false);
  });

  it('generates hashed API credentials and encrypts sensitive strings', () => {
    const { rawKey, prefix, keyHash } = generateApiKeyToken();
    expect(rawKey.startsWith('pl_live_')).toBe(true);
    expect(prefix).toBe(rawKey.slice(0, 16));
    expect(keyHash).toBe(sha256Hex(rawKey));

    const ciphertext = encryptSensitiveString('ghp_secret_token_value');
    expect(ciphertext).not.toContain('ghp_secret_token_value');
    expect(decryptSensitiveString(ciphertext)).toBe('ghp_secret_token_value');
  });

  it('validates request bodies through ZodValidationPipe', () => {
    const pipe = new ZodValidationPipe(RegisterSchema);
    const parsed = pipe.transform({
      email: 'dev@example.com',
      password: 'StrongPassword#123',
      name: 'Dev Engineer',
    });
    expect(parsed.email).toBe('dev@example.com');
    expect(() => pipe.transform({ email: 'bad', password: 'short', name: 'x' })).toThrow(BadRequestException);
  });
});

describe('Prooflayer API auth guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated requests', async () => {
    const guard = new AuthGuard();
    await expect(guard.canActivate(executionContext({ headers: {}, cookies: {} }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('authenticates valid API keys and records lastUsedAt', async () => {
    const rawKey = 'pl_live_testkey123456789012345';
    prismaMock.apiCredential.findUnique.mockResolvedValue({
      id: 'cred-1',
      revokedAt: null,
      expiresAt: null,
      keyHash: sha256Hex(rawKey),
      organizationId: 'org-1',
      user: {
        id: 'user-1',
        email: 'dev@example.com',
        name: 'Dev',
        memberships: [{ organizationId: 'org-1', role: 'ADMIN' }],
      },
    });
    prismaMock.apiCredential.update.mockResolvedValue({});

    const req: Record<string, unknown> = { headers: { 'x-api-key': rawKey } };
    const guard = new AuthGuard();
    expect(await guard.canActivate(executionContext(req))).toBe(true);
    expect((req.auth as { organizationId: string }).organizationId).toBe('org-1');
    expect(prismaMock.apiCredential.update).toHaveBeenCalledOnce();
  });

  it('enforces role hierarchy in RolesGuard', () => {
    const getAllAndOverride = vi.fn<() => string[] | undefined>();
    const guard = new RolesGuard({ getAllAndOverride } as unknown as Reflector);
    const viewerReq = { auth: { role: 'VIEWER' } };
    const adminReq = { auth: { role: 'ADMIN' } };

    // No role metadata -> allow
    getAllAndOverride.mockReturnValueOnce(undefined);
    expect(guard.canActivate(executionContext(viewerReq))).toBe(true);

    // Simulate @RequireRoles('ADMIN', 'OWNER') metadata
    getAllAndOverride.mockReturnValue(['ADMIN', 'OWNER']);
    expect(() => guard.canActivate(executionContext(viewerReq))).toThrow(ForbiddenException);
    expect(guard.canActivate(executionContext(adminReq))).toBe(true);
    expect(RequireRoles('ADMIN')).toBeDefined();
  });
});

describe('Prooflayer API health & queue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reports degraded database status accurately', async () => {
    prismaMock.$queryRaw.mockRejectedValue(new Error('db down'));
    const service = new QueueService();
    const health = new HealthController(service);
    const result = await health.check();
    expect(result.status).toBe('degraded');
    expect(result.dependencies.database).toBe('disconnected');
  });

  it('enqueues scan jobs with deterministic IDs and pings Redis', async () => {
    const service = new QueueService();
    const enqueued = await service.enqueueScan({
      scanId: 'scan-42',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: true,
    });
    expect(enqueued).toEqual({ queued: true, jobId: 'job-1' });
    expect(queueMock.add).toHaveBeenCalledWith(
      'source',
      expect.objectContaining({ scanId: 'scan-42' }),
      expect.objectContaining({ jobId: 'scan-scan-42' }),
    );
    expect(await service.ping()).toBe(true);
    await service.onModuleDestroy();
    expect(queueMock.close).toHaveBeenCalledOnce();
  });
});
