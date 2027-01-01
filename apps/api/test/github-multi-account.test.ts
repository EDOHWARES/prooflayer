import 'reflect-metadata';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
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

const coreMock = vi.hoisted(() => ({
  listAppInstallations: vi.fn(),
  getInstallation: vi.fn(),
  createInstallationAccessToken: vi.fn(),
  listInstallationRepositoriesAllPages: vi.fn(),
  listRepositoryBranchesAllPages: vi.fn(),
  getRepositoryMetadata: vi.fn(),
  resolveInstallationAccessToken: vi.fn(),
  revokeInstallationToken: vi.fn(async () => undefined),
}));

vi.mock('@prooflayer/database', () => ({ prisma: prismaMock, Prisma: {} }));
vi.mock('bullmq', () => ({ Queue: vi.fn(() => queueMock) }));
vi.mock('@prooflayer/scanner-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@prooflayer/scanner-core')>()),
  ...coreMock,
}));

import { getJwtSecret } from '../src/common/auth.guard.js';
import { AuditService } from '../src/common/audit.service.js';
import { GitHubInstallationService } from '../src/common/github-installation.service.js';
import { GitHubController } from '../src/modules/github/github.controller.js';
import { QueueService } from '../src/common/queue.service.js';
import { ScansController } from '../src/modules/scans/scans.controller.js';

function authReq(orgId = 'org-1'): never {
  return {
    auth: {
      userId: 'user-1',
      email: 'dev@example.com',
      name: 'Dev',
      organizationId: orgId,
      role: 'OWNER',
      authMethod: 'jwt',
    },
    headers: {},
  } as never;
}

function installation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-' + String(overrides.installationId ?? '100'),
    installationId: '100',
    organizationId: 'org-1',
    connectedByUserId: 'user-1',
    accountLogin: 'EDOHWARES',
    accountType: 'User',
    accountAvatarUrl: null,
    htmlUrl: 'https://github.com/settings/installations/100',
    repositorySelection: 'ALL',
    permissions: { contents: 'read', metadata: 'read' },
    encryptedAccessToken: encryptSensitiveString('ghs_token_100'),
    tokenExpiresAt: new Date(Date.now() + 3600_000),
    suspendedAt: null,
    revokedAt: null,
    lastSyncedAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

function repo(id: number, owner: string, name: string, isPrivate: boolean, ownerType = 'Organization') {
  return {
    id,
    name,
    full_name: `${owner}/${name}`,
    private: isPrivate,
    html_url: `https://github.com/${owner}/${name}`,
    default_branch: 'main',
    description: `${name} description`,
    updated_at: null,
    owner: { login: owner, type: ownerType, avatar_url: null },
    archived: false,
    disabled: false,
  };
}

const service = new GitHubInstallationService();
const controller = new GitHubController(service, new AuditService());
const scansController = new ScansController(new QueueService(), new AuditService(), service);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.GITHUB_APP_ID = '12345';
  process.env.GITHUB_APP_PRIVATE_KEY = '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----';
  process.env.GITHUB_APP_SLUG = 'prooflayer-security';
  process.env.GITHUB_APP_CALLBACK_URL = 'https://api.example.com/api/github/callback';
  process.env.GITHUB_APP_WEBHOOK_SECRET = 'whsec_test';
  coreMock.listAppInstallations.mockReset();
  coreMock.listInstallationRepositoriesAllPages.mockReset();
  coreMock.listRepositoryBranchesAllPages.mockReset();
  coreMock.getRepositoryMetadata.mockReset();
  coreMock.resolveInstallationAccessToken.mockReset();
  coreMock.listAppInstallations.mockResolvedValue([]);
  coreMock.resolveInstallationAccessToken.mockImplementation(
    async (row: { installationId: string }) => `ghs_token_${row.installationId}`,
  );
  coreMock.getRepositoryMetadata.mockResolvedValue({
    id: 1,
    name: 'Bault',
    full_name: 'BAULTIFY/Bault',
    private: true,
    html_url: 'https://github.com/BAULTIFY/Bault',
    default_branch: 'main',
    description: null,
    updated_at: null,
    owner: { login: 'BAULTIFY', type: 'Organization' },
  });
  coreMock.listRepositoryBranchesAllPages.mockResolvedValue({
    truncated: false,
    branches: [{ name: 'main', commit: { sha: 'a'.repeat(40) }, protected: true }],
  });
  prismaMock.gitHubInstallation.findMany.mockResolvedValue([]);
  prismaMock.gitHubInstallation.findFirst.mockImplementation(
    async ({ where }: { where?: { installationId?: string; organizationId?: string } } = {}) => {
      const rows = (await prismaMock.gitHubInstallation.findMany()) as Array<Record<string, unknown>>;
      return (
        rows.find(
          (r) =>
            (!where?.installationId || r.installationId === where.installationId) &&
            (!where?.organizationId || r.organizationId === where.organizationId),
        ) ?? null
      );
    },
  );
  prismaMock.gitHubInstallation.findUnique.mockResolvedValue(null);
  prismaMock.membership.findFirst.mockResolvedValue({ role: 'OWNER' });
  prismaMock.project.findFirst.mockResolvedValue({
    id: 'proj-1',
    organizationId: 'org-1',
    repositoryUrl: null,
    defaultBranch: 'main',
  });
});

describe('Multi-account & organization repository discovery', () => {
  const personal = installation({
    installationId: '100',
    accountLogin: 'EDOHWARES',
    accountType: 'User',
    htmlUrl: 'https://github.com/settings/installations/100',
  });
  const baultify = installation({
    installationId: '200',
    accountLogin: 'BAULTIFY',
    accountType: 'Organization',
    htmlUrl: 'https://github.com/organizations/BAULTIFY/settings/installations/200',
  });
  const otherOrg = installation({
    installationId: '300',
    accountLogin: 'OTHERORG',
    accountType: 'Organization',
    htmlUrl: 'https://github.com/organizations/OTHERORG/settings/installations/300',
  });

  it('discovers personal public and private repositories with owner type', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([personal]);
    coreMock.listInstallationRepositoriesAllPages.mockResolvedValueOnce({
      totalCount: 2,
      pagesFetched: 1,
      truncated: false,
      repositories: [repo(1, 'EDOHWARES', 'portfolio', false, 'User'), repo(2, 'EDOHWARES', 'secret-app', true, 'User')],
    });

    const result = await controller.repositories(authReq());
    expect(result.totalCount).toBe(2);
    expect(result.repositories.map((r: { fullName: string; private: boolean; ownerType: string }) => [r.fullName, r.private, r.ownerType])).toEqual([
      ['EDOHWARES/portfolio', false, 'User'],
      ['EDOHWARES/secret-app', true, 'User'],
    ]);
    expect(result.repositories[0].installationId).toBe('100');
  });

  it('discovers organization-owned public and private repositories via its own installation', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([baultify]);
    coreMock.listInstallationRepositoriesAllPages.mockResolvedValueOnce({
      totalCount: 2,
      pagesFetched: 1,
      truncated: false,
      repositories: [repo(10, 'BAULTIFY', 'Bault', true), repo(11, 'BAULTIFY', 'website', false)],
    });

    const result = await controller.repositories(authReq());
    expect(result.repositories.map((r: { fullName: string; ownerType: string; installationId: string }) => [r.fullName, r.ownerType, r.installationId])).toEqual([
      ['BAULTIFY/Bault', 'Organization', '200'],
      ['BAULTIFY/website', 'Organization', '200'],
    ]);
  });

  it('combines multiple installations and multiple organizations into one deduplicated discovery result', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([personal, baultify, otherOrg]);
    coreMock.listInstallationRepositoriesAllPages
      .mockResolvedValueOnce({
        totalCount: 2,
        pagesFetched: 1,
        truncated: false,
        repositories: [repo(1, 'EDOHWARES', 'prooflayer', true, 'User'), repo(2, 'EDOHWARES', 'portfolio', false, 'User')],
      })
      .mockResolvedValueOnce({
        totalCount: 1,
        pagesFetched: 1,
        truncated: false,
        repositories: [repo(10, 'BAULTIFY', 'Bault', true)],
      })
      .mockResolvedValueOnce({
        totalCount: 2,
        pagesFetched: 1,
        truncated: false,
        repositories: [repo(20, 'OTHERORG', 'repository-a', true), repo(21, 'OTHERORG', 'repository-b', false)],
      });

    const result = await controller.repositories(authReq());
    expect(result.totalCount).toBe(5);
    expect(result.installations).toHaveLength(3);
    expect(result.errors).toEqual([]);
    expect(result.repositories.map((r: { fullName: string }) => r.fullName)).toEqual([
      'BAULTIFY/Bault',
      'EDOHWARES/portfolio',
      'EDOHWARES/prooflayer',
      'OTHERORG/repository-a',
      'OTHERORG/repository-b',
    ]);
    expect(result.repositories.find((r: { fullName: string }) => r.fullName === 'BAULTIFY/Bault').installationId).toBe('200');
  });

  it('preserves installation associations when two installations can access the same repository', async () => {
    const shared = installation({
      installationId: '400',
      accountLogin: 'SHAREDORG',
      accountType: 'Organization',
    });
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([baultify, shared]);
    coreMock.listInstallationRepositoriesAllPages
      .mockResolvedValueOnce({ totalCount: 1, pagesFetched: 1, truncated: false, repositories: [repo(10, 'BAULTIFY', 'Bault', true)] })
      .mockResolvedValueOnce({ totalCount: 1, pagesFetched: 1, truncated: false, repositories: [repo(10, 'BAULTIFY', 'Bault', true)] });

    const result = await controller.repositories(authReq());
    expect(result.totalCount).toBe(1);
    expect(result.repositories[0].installationIds).toEqual(['200', '400']);
  });

  it('paginates unified discovery and searches by repository name', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([personal, baultify]);
    const many = Array.from({ length: 120 }, (_, idx) => repo(idx + 1, 'EDOHWARES', `repo-${idx + 1}`, false, 'User'));
    coreMock.listInstallationRepositoriesAllPages.mockImplementation(async (token: string) =>
      token === 'ghs_token_100'
        ? { totalCount: 120, pagesFetched: 2, truncated: false, repositories: many }
        : { totalCount: 1, pagesFetched: 1, truncated: false, repositories: [repo(500, 'BAULTIFY', 'Bault', true)] },
    );

    const page1 = await controller.repositories(authReq(), undefined, undefined, '1', '100');
    expect(page1.repositories).toHaveLength(100);
    expect(page1.totalCount).toBe(121);
    expect(page1.hasMore).toBe(true);
    const page2 = await controller.repositories(authReq(), undefined, undefined, '2', '100');
    expect(page2.repositories).toHaveLength(21);
    expect(page2.hasMore).toBe(false);

    const searched = await controller.repositories(authReq(), undefined, 'bault', '1', '100');
    expect(searched.filteredCount).toBe(1);
    expect(searched.repositories[0].fullName).toBe('BAULTIFY/Bault');
    expect(searched.totalCount).toBe(121);
  });

  it('selects branches for a repository using its specific installation', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([personal, baultify]);
    coreMock.getRepositoryMetadata.mockResolvedValue(repo(10, 'BAULTIFY', 'Bault', true));
    coreMock.listRepositoryBranchesAllPages.mockResolvedValue({
      truncated: false,
      branches: [
        { name: 'main', commit: { sha: 'a'.repeat(40) }, protected: true },
        { name: 'release/1.0', commit: { sha: 'b'.repeat(40) }, protected: false },
      ],
    });

    const result = await controller.branches(authReq(), 'BAULTIFY', 'Bault', undefined, 'release');
    expect(result.installationId).toBe('200');
    expect(result.repository.private).toBe(true);
    expect(result.branches.map((b: { name: string }) => b.name)).toEqual(['release/1.0']);
    expect(coreMock.listRepositoryBranchesAllPages).toHaveBeenCalledWith('ghs_token_200', 'BAULTIFY', 'Bault');
  });
});

describe('Missing access, approvals, revocation and isolation', () => {
  it('explains a missing organization installation and provides a state-bound install URL', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([]);
    const result = await controller.repositories(authReq());
    expect(result.errors[0]?.reason).toBe('NO_INSTALLATION');
    expect(result.errors[0]?.message).toContain('Install Prooflayer');

    const { url } = await controller.installUrl(authReq());
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/apps/prooflayer-security/installations/new');
    expect(parsed.searchParams.get('redirect_uri')).toBe('https://api.example.com/api/github/callback');
    const state = jwt.verify(parsed.searchParams.get('state')!, getJwtSecret()) as Record<string, unknown>;
    expect(state).toMatchObject({ sub: 'user-1', orgId: 'org-1', purpose: 'github-app-install' });
  });

  it('surfaces excluded repositories, administrator approval and rate limits without claiming repos do not exist', async () => {
    const personal = installation({ installationId: '100', accountLogin: 'EDOHWARES', accountType: 'User' });
    const org = installation({ installationId: '200', accountLogin: 'BAULTIFY', accountType: 'Organization' });
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([personal, org]);
    coreMock.resolveInstallationAccessToken.mockImplementation(async (row: { installationId: string }) => {
      if (row.installationId === '200') throw new GitHubApiError('Resource not accessible by integration', 403);
      return 'ghs_token_100';
    });
    coreMock.listInstallationRepositoriesAllPages.mockResolvedValue({
      totalCount: 1,
      pagesFetched: 1,
      truncated: false,
      repositories: [repo(1, 'EDOHWARES', 'portfolio', false, 'User')],
    });

    const result = await controller.repositories(authReq());
    expect(result.repositories).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ installationId: '200', accountLogin: 'BAULTIFY', reason: 'FORBIDDEN' });
    expect(result.errors[0]?.message).toMatch(/excluded|approval|permissions/i);

    coreMock.resolveInstallationAccessToken.mockImplementation(async (row: { installationId: string }) => {
      if (row.installationId === '200') {
        throw new GitHubApiError('GitHub API rate limit reached. Retry after 30s.', 429, 30);
      }
      return 'ghs_token_100';
    });
    const rateLimited = await controller.repositories(authReq());
    expect(rateLimited.repositories).toHaveLength(1);
    expect(rateLimited.errors.map((e: { reason: string }) => e.reason)).toEqual(['RATE_LIMIT']);
  });

  it('explains organization administrator approval requirements and transferred/deleted repositories', async () => {
    const org = installation({ installationId: '200', accountLogin: 'BAULTIFY', accountType: 'Organization' });
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([org]);
    coreMock.getRepositoryMetadata.mockRejectedValueOnce(
      new GitHubApiError('Resource not accessible by integration', 403),
    );

    await expect(service.resolveAccessTokenForRepository('org-1', 'BAULTIFY', 'Bault')).rejects.toThrow(
      /approval|excluded|insufficient/i,
    );

    coreMock.getRepositoryMetadata.mockRejectedValueOnce(new GitHubApiError('Not Found', 404));
    await expect(controller.branches(authReq(), 'BAULTIFY', 'deleted-repo')).rejects.toThrow(/not accessible|install/i);
  });

  it('reconciles remote suspension and hides suspended installations from discovery', async () => {
    const org = installation({ installationId: '200', accountLogin: 'BAULTIFY', accountType: 'Organization' });
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([org]);
    coreMock.listAppInstallations.mockResolvedValue([
      {
        id: 200,
        account: { login: 'BAULTIFY', type: 'Organization' },
        html_url: org.htmlUrl,
        suspended_at: new Date().toISOString(),
        repository_selection: 'ALL',
        permissions: { contents: 'read', metadata: 'read' },
      },
    ]);

    prismaMock.gitHubInstallation.findMany.mockImplementationOnce(async () => [org]).mockResolvedValue([]);

    const status = await controller.status(authReq(), 'true');
    expect(status.installations).toEqual([]);
    expect(prismaMock.gitHubInstallation.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ suspendedAt: expect.any(Date) }) }),
    );
  });

  it('marks installation revoked on 404 and refreshes expired installation tokens', async () => {
    const expired = installation({ installationId: '200', tokenExpiresAt: new Date(Date.now() - 60_000) });
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(expired);
    coreMock.resolveInstallationAccessToken.mockRejectedValueOnce(new GitHubApiError('Installation not found', 404));
    await expect(service.resolveAccessToken('200', 'org-1')).rejects.toThrow(/revoked/i);
    expect(prismaMock.gitHubInstallation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ revokedAt: expect.any(Date) }) }),
    );

    coreMock.resolveInstallationAccessToken.mockResolvedValueOnce('ghs_fresh_200');
    expect(await service.resolveAccessToken('200', 'org-1')).toBe('ghs_fresh_200');
  });

  it('handles installation_repositories access updates via signed webhook', async () => {
    const body = {
      action: 'removed',
      repository_selection: 'SELECTED',
      installation: { id: 200 },
      repositories_removed: [{ full_name: 'BAULTIFY/Bault' }],
    };
    const signature =
      'sha256=' +
      (await import('node:crypto'))
        .createHmac('sha256', 'whsec_test')
        .update(JSON.stringify(body))
        .digest('hex');
    prismaMock.gitHubInstallation.findUnique.mockResolvedValue({ organizationId: 'org-1' });

    const req = {
      body,
      rawBody: Buffer.from(JSON.stringify(body)),
      header: (name: string) =>
        name === 'x-hub-signature-256' ? signature : name === 'x-github-event' ? 'installation_repositories' : undefined,
    } as never;
    expect(await controller.webhook(req)).toEqual({ ok: true });
    expect(prismaMock.gitHubInstallation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ repositorySelection: 'SELECTED' }) }),
    );
    expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'GITHUB_APP_REPOSITORIES_UPDATED' }) }),
    );

    const badReq = {
      body,
      rawBody: Buffer.from(JSON.stringify(body)),
      header: () => 'sha256=invalid',
    } as never;
    await expect(controller.webhook(badReq)).rejects.toThrow(UnauthorizedException);
  });

  it('never exposes another tenant’s installations during reconciliation or lookup', async () => {
    const mine = installation({ installationId: '100', accountLogin: 'EDOHWARES', accountType: 'User' });
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([mine]);
    coreMock.listAppInstallations.mockResolvedValue([
      { id: 100, account: { login: 'EDOHWARES', type: 'User', avatar_url: null, html_url: null }, html_url: mine.htmlUrl, suspended_at: null, repository_selection: 'ALL', permissions: { contents: 'read', metadata: 'read' } },
      { id: 999, account: { login: 'OTHER_CUSTOMER', type: 'Organization', avatar_url: null, html_url: null }, html_url: 'https://github.com/organizations/OTHER_CUSTOMER/settings/installations/999', suspended_at: null, repository_selection: 'ALL', permissions: { contents: 'read', metadata: 'read' } },
    ]);

    const status = await controller.status(authReq('org-1'), 'true');
    expect(status.installations.map((i: { accountLogin: string }) => i.accountLogin)).toEqual(['EDOHWARES']);
    expect(JSON.stringify(status)).not.toContain('OTHER_CUSTOMER');

    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(null);
    await expect(service.resolveAccessToken('999', 'org-1')).rejects.toThrow(ForbiddenException);
  });

  it('rejects a callback that tries to bind an installation owned by another tenant', async () => {
    prismaMock.gitHubInstallation.findUnique.mockResolvedValue({ organizationId: 'org-2' });
    const state = jwt.sign(
      { sub: 'user-1', orgId: 'org-1', purpose: 'github-app-install' },
      getJwtSecret(),
      { expiresIn: '10m' },
    );
    const redirect = vi.fn();
    await controller.callback(
      '999',
      'install',
      state,
      undefined,
      { headers: { accept: 'text/html' } } as never,
      { redirect } as never,
    );
    expect(redirect).toHaveBeenCalledWith(expect.stringContaining('reason=tenant_conflict'));
    expect(coreMock.createInstallationAccessToken).not.toHaveBeenCalled();
  });
});

describe('Repository-to-installation selection and private scan execution', () => {
  const personal = installation({ installationId: '100', accountLogin: 'EDOHWARES', accountType: 'User' });
  const org = installation({ installationId: '200', accountLogin: 'BAULTIFY', accountType: 'Organization' });

  it('picks the organization installation for an organization repository and the personal installation for a personal one', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([personal, org]);
    coreMock.getRepositoryMetadata.mockImplementation(async (_token: string, owner: string, name: string) =>
      repo(1, owner, name, true, owner === 'BAULTIFY' ? 'Organization' : 'User'),
    );

    const orgResolution = await service.resolveAccessTokenForRepository('org-1', 'BAULTIFY', 'Bault');
    expect(orgResolution.installation.installationId).toBe('200');
    expect(orgResolution.accessToken).toBe('ghs_token_200');

    const personalResolution = await service.resolveAccessTokenForRepository('org-1', 'EDOHWARES', 'prooflayer');
    expect(personalResolution.installation.installationId).toBe('100');
    expect(personalResolution.accessToken).toBe('ghs_token_100');
  });

  it('explains inaccessible repositories when no connected installation has access', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([personal]);
    coreMock.getRepositoryMetadata.mockRejectedValue(new GitHubApiError('Not Found', 404));
    await expect(service.resolveAccessTokenForRepository('org-1', 'BAULTIFY', 'Bault')).rejects.toThrow(
      /install Prooflayer on BAULTIFY/i,
    );
  });

  it('scans a private organization repository by auto-resolving the correct installation and recording metadata', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([personal, org]);
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(org);
    coreMock.getRepositoryMetadata.mockResolvedValue(repo(10, 'BAULTIFY', 'Bault', true));

    const result = await scansController.triggerSourceScan(authReq(), {
      projectId: 'proj-1',
      sourceType: 'GITHUB',
      repositoryUrl: 'https://github.com/BAULTIFY/Bault',
      branch: 'main',
      enableAiEnrichment: true,
    });

    expect(result.queued).toBe(true);
    expect(prismaMock.scan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          repositoryUrl: 'https://github.com/BAULTIFY/Bault',
          repositoryOwner: 'BAULTIFY',
          repositoryName: 'Bault',
          installationId: '200',
          branch: 'main',
          commitSha: 'a'.repeat(40),
        }),
      }),
    );
  });

  it('keeps manual public GitHub submissions working without any installation', async () => {
    prismaMock.gitHubInstallation.findMany.mockResolvedValue([]);
    const result = await scansController.triggerSourceScan(authReq(), {
      projectId: 'proj-1',
      sourceType: 'GITHUB',
      repositoryUrl: 'https://github.com/octocat/Hello-World',
      branch: 'master',
      enableAiEnrichment: true,
    });
    expect(result.queued).toBe(true);
    expect(prismaMock.scan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          installationId: null,
          repositoryOwner: 'octocat',
          repositoryName: 'Hello-World',
        }),
      }),
    );
  });
});
