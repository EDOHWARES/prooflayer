import 'reflect-metadata';
import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { encryptSensitiveString, GitHubApiError } from '@prooflayer/scanner-core';
import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  gitHubInstallation: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    upsert: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({})),
  },
  membership: { findFirst: vi.fn() },
  auditLog: { create: vi.fn(async () => ({})) },
  project: { findFirst: vi.fn() },
  scan: { create: vi.fn(async ({ data }: { data: unknown }) => ({ id: 'scan-1', ...data })) },
}));

const queueMock = vi.hoisted(() => ({
  add: vi.fn(async () => ({ id: 'job-1' })),
  client: Promise.resolve({ ping: vi.fn(async () => 'PONG') }),
  close: vi.fn(async () => undefined),
}));

const githubCoreMock = vi.hoisted(() => ({
  getInstallation: vi.fn(),
  listAppInstallations: vi.fn(async () => []),
  createInstallationAccessToken: vi.fn(),
  listInstallationRepositories: vi.fn(),
  listInstallationRepositoriesAllPages: vi.fn(),
  listRepositoryBranches: vi.fn(),
  listRepositoryBranchesAllPages: vi.fn(),
  getRepositoryMetadata: vi.fn(),
  revokeInstallationToken: vi.fn(async () => undefined),
  resolveInstallationAccessToken: vi.fn(),
}));

vi.mock('@prooflayer/database', () => ({ prisma: prismaMock, Prisma: {} }));
vi.mock('bullmq', () => ({ Queue: vi.fn(() => queueMock) }));
vi.mock('@prooflayer/scanner-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@prooflayer/scanner-core')>()),
  ...githubCoreMock,
}));

import { getJwtSecret } from '../src/common/auth.guard.js';
import { GitHubInstallationService } from '../src/common/github-installation.service.js';
import { QueueService } from '../src/common/queue.service.js';
import { GitHubController } from '../src/modules/github/github.controller.js';
import { ScansController } from '../src/modules/scans/scans.controller.js';
import { AuditService } from '../src/common/audit.service.js';

function authReq(overrides: Record<string, unknown> = {}): never {
  return {
    auth: {
      userId: 'user-1',
      email: 'dev@example.com',
      name: 'Dev',
      organizationId: 'org-1',
      role: 'OWNER',
      authMethod: 'jwt',
    },
    headers: {},
    ...overrides,
  } as never;
}

function callbackRes(): { res: never; redirect: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn>; status: ReturnType<typeof vi.fn> } {
  const redirect = vi.fn();
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  return { res: { redirect, json, status } as never, redirect, json, status };
}

const activeInstallation = {
  id: 'row-1',
  installationId: '123456',
  organizationId: 'org-1',
  connectedByUserId: 'user-1',
  accountLogin: 'acme',
  accountType: 'Organization',
  encryptedAccessToken: encryptSensitiveString('ghs_cached_token'),
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
  suspendedAt: null,
  revokedAt: null,
};

describe('GitHub App installation service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    delete process.env.GITHUB_APP_SLUG;
    delete process.env.GITHUB_APP_CALLBACK_URL;
    delete process.env.APP_URL;
    delete process.env.GITHUB_APP_WEBHOOK_SECRET;
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([]);
    githubCoreMock.listAppInstallations.mockResolvedValue([]);
    githubCoreMock.resolveInstallationAccessToken.mockImplementation(async (installation: { encryptedAccessToken: string | null }) => {
      if (!installation.encryptedAccessToken) throw new GitHubApiError('Not Found', 404);
      return 'ghs_cached_token';
    });
  });

  it('scopes active installation lookups to the requesting organization', async () => {
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(activeInstallation);
    const service = new GitHubInstallationService();
    expect(await service.resolveAccessToken('123456', 'org-1')).toBe('ghs_cached_token');
    expect(prismaMock.gitHubInstallation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', installationId: '123456' }) }),
    );

    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(null);
    await expect(service.resolveAccessToken('123456', 'org-2')).rejects.toThrow(ForbiddenException);
  });

  it('marks an installation revoked when GitHub returns 404 during token resolution', async () => {
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue({
      ...activeInstallation,
      encryptedAccessToken: null,
    });
    githubCoreMock.resolveInstallationAccessToken.mockImplementation(async () => {
      throw new GitHubApiError('Installation not found', 404);
    });
    const service = new GitHubInstallationService();
    await expect(service.resolveAccessToken('123456', 'org-1')).rejects.toThrow(/revoked/i);
    expect(prismaMock.gitHubInstallation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ revokedAt: expect.any(Date) }) }),
    );
  });

  it('translates GitHub rate limit errors into HTTP 429 with retry-after', async () => {
    githubCoreMock.resolveInstallationAccessToken.mockRejectedValue(
      new GitHubApiError('GitHub API rate limit reached. Retry after 30s.', 429, 30),
    );
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(activeInstallation);
    await expect(new GitHubInstallationService().resolveAccessToken('123456', 'org-1')).rejects.toMatchObject({
      status: 429,
      response: { retryAfterSeconds: 30 },
    });
  });
});

describe('GitHub App controller', () => {
  const service = new GitHubInstallationService();
  const audit = new AuditService();
  const controller = new GitHubController(service, audit);

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    delete process.env.GITHUB_APP_SLUG;
    delete process.env.GITHUB_APP_CALLBACK_URL;
    delete process.env.APP_URL;
    delete process.env.GITHUB_APP_WEBHOOK_SECRET;
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([activeInstallation]);
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(activeInstallation);
    githubCoreMock.listAppInstallations.mockResolvedValue([]);
  });

  function configureApp() {
    process.env.GITHUB_APP_ID = '12345';
    process.env.GITHUB_APP_PRIVATE_KEY = '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----';
    process.env.GITHUB_APP_SLUG = 'prooflayer-app';
  }

  function signedState(overrides: Record<string, unknown> = {}) {
    return jwt.sign(
      { sub: 'user-1', orgId: 'org-1', purpose: 'github-app-install', ...overrides },
      getJwtSecret(),
      { expiresIn: '10m' },
    );
  }

  it('reports unconfigured status with exact required env vars and no credentials', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([]);
    const result = await controller.status(authReq());
    expect(result.configured).toBe(false);
    expect(result.requiredEnvVars).toEqual(['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_APP_SLUG']);
    expect(result.publicRepoCloningEnabled).toBe(true);
    expect(JSON.stringify(result)).not.toContain('ghs_');
  });

  it('issues a state-bound installation URL only when the App is configured', async () => {
    await expect(controller.installUrl(authReq())).rejects.toThrow(BadRequestException);
    configureApp();
    const { url } = await controller.installUrl(authReq());
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/apps/prooflayer-app/installations/new');
    const state = jwt.verify(parsed.searchParams.get('state')!, getJwtSecret()) as Record<string, unknown>;
    expect(state).toMatchObject({ sub: 'user-1', orgId: 'org-1', purpose: 'github-app-install' });
  });

  it('rejects callback with missing/invalid state or tenant conflict', async () => {
    configureApp();
    const { res, redirect } = callbackRes();
    await controller.callback('123456', 'install', undefined, undefined, { headers: { accept: 'text/html' } } as never, res);
    expect(redirect).toHaveBeenCalledWith(expect.stringContaining('reason=state'));

    prismaMock.gitHubInstallation.findUnique.mockResolvedValue({ organizationId: 'org-other' });
    await controller.callback('123456', 'install', signedState(), undefined, { headers: { accept: 'text/html' } } as never, res);
    expect(redirect).toHaveBeenCalledWith(expect.stringContaining('reason=tenant_conflict'));
  });

  it('refuses GitHub App installations that request write permissions', async () => {
    configureApp();
    prismaMock.gitHubInstallation.findUnique.mockResolvedValue(null);
    prismaMock.membership.findFirst.mockResolvedValue({ role: 'OWNER' });
    githubCoreMock.getInstallation.mockResolvedValue({
      id: 123456,
      account: { login: 'acme', type: 'Organization', avatar_url: null, html_url: null },
      html_url: 'https://github.com/organizations/acme/settings/installations/123456',
      suspended_at: null,
      repository_selection: 'ALL',
      permissions: { contents: 'write', metadata: 'read' },
    });
    const { res, redirect } = callbackRes();
    await controller.callback('123456', 'install', signedState(), undefined, { headers: { accept: 'text/html' } } as never, res);
    expect(redirect).toHaveBeenCalledWith(expect.stringContaining('reason=permissions'));
    expect(githubCoreMock.createInstallationAccessToken).not.toHaveBeenCalled();
  });

  it('completes a read-only installation callback and stores an encrypted token', async () => {
    configureApp();
    prismaMock.gitHubInstallation.findUnique.mockResolvedValue(null);
    prismaMock.membership.findFirst.mockResolvedValue({ role: 'OWNER' });
    githubCoreMock.getInstallation.mockResolvedValue({
      id: 123456,
      account: { login: 'acme', type: 'Organization', avatar_url: 'https://avatars.example/acme', html_url: 'https://github.com/acme' },
      html_url: 'https://github.com/organizations/acme/settings/installations/123456',
      suspended_at: null,
      repository_selection: 'SELECTED',
      permissions: { contents: 'read', metadata: 'read' },
    });
    githubCoreMock.createInstallationAccessToken.mockResolvedValue({
      token: 'ghs_super_secret_installation_token',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      permissions: { contents: 'read', metadata: 'read' },
      repository_selection: 'SELECTED',
    });
    const { res, json } = callbackRes();
    await controller.callback(
      '123456',
      'install',
      signedState(),
      undefined,
      { headers: { accept: 'application/json' } } as never,
      res,
    );
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    expect(prismaMock.gitHubInstallation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { installationId: '123456' },
        create: expect.objectContaining({
          encryptedAccessToken: expect.stringMatching(/^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/),
          repositorySelection: 'SELECTED',
        }),
      }),
    );
    const saved = prismaMock.gitHubInstallation.upsert.mock.calls[0]?.[0] as { create: { encryptedAccessToken: string } };
    expect(saved.create.encryptedAccessToken).not.toContain('ghs_super_secret');
  });

  it('lists and searches accessible repositories, handling revoked and rate-limited states', async () => {
    githubCoreMock.resolveInstallationAccessToken.mockResolvedValue('ghs_cached_token');
    githubCoreMock.listInstallationRepositoriesAllPages.mockResolvedValueOnce({
      totalCount: 2,
      pagesFetched: 1,
      truncated: false,
      repositories: [
        { id: 1, name: 'api', full_name: 'acme/api', private: true, html_url: 'https://github.com/acme/api', default_branch: 'main', description: null, updated_at: null, owner: { login: 'acme', type: 'Organization' } },
        { id: 2, name: 'web', full_name: 'acme/web', private: false, html_url: 'https://github.com/acme/web', default_branch: 'develop', description: null, updated_at: null, owner: { login: 'acme', type: 'Organization' } },
      ],
    });
    const result = await controller.repositories(authReq(), '123456', 'web', '1');
    expect(result.repositories.map((r: { fullName: string }) => r.fullName)).toEqual(['acme/web']);
    expect(result.totalCount).toBe(2);

    githubCoreMock.resolveInstallationAccessToken.mockRejectedValue(new ForbiddenException('revoked'));
    await expect(controller.repositories(authReq(), '123456')).rejects.toThrow(ForbiddenException);

    githubCoreMock.resolveInstallationAccessToken.mockResolvedValue('ghs_cached_token');
    githubCoreMock.listInstallationRepositoriesAllPages.mockRejectedValue(
      new GitHubApiError('GitHub API rate limit reached. Retry after 12s.', 429, 12),
    );
    await expect(controller.repositories(authReq(), '123456')).rejects.toMatchObject({ status: 429 });
  });

  it('loads branch metadata and rejects inaccessible repositories', async () => {
    githubCoreMock.resolveInstallationAccessToken.mockResolvedValue('ghs_cached_token');
    githubCoreMock.getRepositoryMetadata.mockResolvedValue({
      full_name: 'acme/api',
      default_branch: 'main',
      private: true,
      owner: { login: 'acme', type: 'Organization' },
    });
    githubCoreMock.listRepositoryBranchesAllPages.mockResolvedValue({
      truncated: false,
      branches: [{ name: 'main', commit: { sha: 'deadbeef1234' }, protected: true }],
    });
    const result = await controller.branches(authReq(), 'acme', 'api', '123456');
    expect(result.branches).toEqual([{ name: 'main', commitSha: 'deadbeef1234', protected: true }]);
    expect(result.repository.defaultBranch).toBe('main');

    githubCoreMock.getRepositoryMetadata.mockRejectedValue(new GitHubApiError('Not Found', 404));
    await expect(controller.branches(authReq(), 'acme', 'hidden', '123456')).rejects.toThrow(ForbiddenException);
  });

  it('disconnects an installation by revoking its cached token and marking revoked', async () => {
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(activeInstallation);
    const result = await controller.disconnect(authReq(), '123456');
    expect(result).toEqual({ ok: true });
    expect(githubCoreMock.revokeInstallationToken).toHaveBeenCalledWith('ghs_cached_token');
    expect(prismaMock.gitHubInstallation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ revokedAt: expect.any(Date) }) }),
    );
  });

  it('verifies webhook signatures before handling installation revocation', async () => {
    const body = { action: 'deleted', installation: { id: 123456 } };
    const req = {
      body,
      rawBody: Buffer.from(JSON.stringify(body)),
      header: (name: string) => (name === 'x-hub-signature-256' ? 'sha256=invalid' : 'installation'),
    } as never;
    await expect(controller.webhook(req)).rejects.toThrow(UnauthorizedException);
    expect(prismaMock.gitHubInstallation.updateMany).not.toHaveBeenCalled();
  });
});

describe('Scan submission via existing /api/scans/source', () => {
  const controller = new ScansController(new QueueService(), new AuditService(), new GitHubInstallationService());

  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.project.findFirst.mockResolvedValue({
      id: 'proj-1',
      organizationId: 'org-1',
      repositoryUrl: 'https://github.com/acme/api',
      defaultBranch: 'main',
    });
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([]);
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(activeInstallation);
  });

  it('keeps manual public GitHub URL submission working without an installation', async () => {
    const result = await controller.triggerSourceScan(
      authReq(),
      {
        projectId: 'proj-1',
        sourceType: 'GITHUB',
        repositoryUrl: 'https://github.com/acme/api',
        branch: 'main',
        enableAiEnrichment: true,
      },
    );
    expect(result.queued).toBe(true);
    expect(prismaMock.scan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sourceType: 'GITHUB',
          repositoryUrl: 'https://github.com/acme/api',
          installationId: null,
        }),
      }),
    );
  });

  it('validates repository access & branch for connected scans and pins installationId', async () => {
    githubCoreMock.resolveInstallationAccessToken.mockResolvedValue('ghs_cached_token');
    githubCoreMock.getRepositoryMetadata.mockResolvedValue({ full_name: 'acme/private-api', private: true });
    githubCoreMock.listRepositoryBranchesAllPages.mockResolvedValue({
      truncated: false,
      branches: [
        { name: 'main', commit: { sha: 'abc' }, protected: true },
        { name: 'release', commit: { sha: 'def' }, protected: false },
      ],
    });
    const result = await controller.triggerSourceScan(
      authReq(),
      {
        projectId: 'proj-1',
        sourceType: 'GITHUB',
        repositoryUrl: 'https://github.com/acme/private-api',
        branch: 'release',
        installationId: '123456',
        enableAiEnrichment: true,
      },
    );
    expect(result.queued).toBe(true);
    expect(prismaMock.scan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          repositoryUrl: 'https://github.com/acme/private-api',
          installationId: '123456',
          branch: 'release',
        }),
      }),
    );
  });

  it('rejects connected scans when installation access is revoked or branch is missing', async () => {
    githubCoreMock.resolveInstallationAccessToken.mockResolvedValue('ghs_cached_token');
    githubCoreMock.getRepositoryMetadata.mockRejectedValue(new GitHubApiError('Not Found', 404));
    await expect(
      controller.triggerSourceScan(authReq(), {
        projectId: 'proj-1',
        sourceType: 'GITHUB',
        repositoryUrl: 'https://github.com/acme/private-api',
        branch: 'main',
        installationId: '123456',
        enableAiEnrichment: true,
      }),
    ).rejects.toThrow(ForbiddenException);

    githubCoreMock.getRepositoryMetadata.mockResolvedValue({ full_name: 'acme/private-api', private: true });
    githubCoreMock.listRepositoryBranchesAllPages.mockResolvedValue({
      truncated: false,
      branches: [{ name: 'main', commit: { sha: 'abc' }, protected: true }],
    });
    await expect(
      controller.triggerSourceScan(authReq(), {
        projectId: 'proj-1',
        sourceType: 'GITHUB',
        repositoryUrl: 'https://github.com/acme/private-api',
        branch: 'no-such-branch',
        installationId: '123456',
        enableAiEnrichment: true,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prismaMock.scan.create).not.toHaveBeenCalled();
  });

  it('rejects installationId belonging to another organization', async () => {
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(null);
    await expect(
      controller.triggerSourceScan(authReq(), {
        projectId: 'proj-1',
        sourceType: 'GITHUB',
        repositoryUrl: 'https://github.com/acme/private-api',
        branch: 'main',
        installationId: '999',
        enableAiEnrichment: true,
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(prismaMock.scan.create).not.toHaveBeenCalled();
  });
});
