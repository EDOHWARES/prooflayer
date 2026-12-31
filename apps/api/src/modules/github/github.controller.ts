import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { prisma } from '@prooflayer/database';
import {
  buildAppInstallUrl,
  createInstallationAccessToken,
  decryptSensitiveString,
  encryptSensitiveString,
  getGitHubAppConfig,
  getGitHubAppRequiredEnvVars,
  getInstallation,
  GitHubApiError,
  hasWritePermissions,
  listInstallationRepositories,
  getRepositoryMetadata,
  listRepositoryBranches,
  revokeInstallationToken,
  verifyGitHubWebhookSignature,
} from '@prooflayer/scanner-core';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, getJwtSecret, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { GitHubInstallationService } from '../../common/github-installation.service.js';

interface InstallStatePayload {
  sub: string;
  orgId: string;
  purpose: 'github-app-install';
}

function appRedirectUrl(): string {
  return (process.env.APP_URL ?? 'http://localhost:3100').replace(/\/$/, '');
}

function safeRepo(repo: {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  html_url: string;
  default_branch: string;
  description: string | null;
  updated_at: string | null;
  owner: { login: string; type: string; avatar_url?: string | null };
  archived?: boolean;
  disabled?: boolean;
}) {
  return {
    id: repo.id,
    name: repo.name,
    fullName: repo.full_name,
    private: repo.private,
    htmlUrl: repo.html_url,
    defaultBranch: repo.default_branch,
    description: repo.description,
    updatedAt: repo.updated_at,
    owner: repo.owner?.login ?? '',
    ownerAvatarUrl: repo.owner?.avatar_url ?? null,
    archived: Boolean(repo.archived),
    disabled: Boolean(repo.disabled),
  };
}

@Controller('api/github')
export class GitHubController {
  constructor(
    private readonly installations: GitHubInstallationService,
    private readonly audit: AuditService,
  ) {}

  private requireApp() {
    const config = getGitHubAppConfig();
    const missing = getGitHubAppRequiredEnvVars();
    if (!config || missing.length > 0) {
      throw new BadRequestException({
        message: 'GitHub App is not configured. Set GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY, and GITHUB_APP_SLUG.',
        requiredEnvVars: missing,
      });
    }
    return { config, slug: process.env.GITHUB_APP_SLUG!.trim() };
  }

  @Get('status')
  @UseGuards(AuthGuard)
  async status(@Req() req: AuthenticatedRequest) {
    const missing = getGitHubAppRequiredEnvVars();
    const connected = await prisma.gitHubInstallation.findMany({
      where: { organizationId: req.auth!.organizationId, revokedAt: null, suspendedAt: null },
      select: {
        id: true,
        installationId: true,
        accountLogin: true,
        accountType: true,
        accountAvatarUrl: true,
        htmlUrl: true,
        repositorySelection: true,
        permissions: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      configured: missing.length === 0,
      requiredEnvVars: missing,
      appSlug: process.env.GITHUB_APP_SLUG?.trim() ?? null,
      setupUrl: (process.env.GITHUB_APP_CALLBACK_URL?.trim() ||
        `${(process.env.API_PUBLIC_URL ?? 'http://localhost:4100').replace(/\/$/, '')}/api/github/callback`),
      publicRepoCloningEnabled: true,
      installations: connected.map((item) => ({
        id: item.id,
        installationId: item.installationId,
        accountLogin: item.accountLogin,
        accountType: item.accountType,
        accountAvatarUrl: item.accountAvatarUrl,
        htmlUrl: item.htmlUrl,
        repositorySelection: item.repositorySelection,
        permissions: item.permissions,
        connectedAt: item.createdAt,
      })),
    };
  }

  @Get('install-url')
  @UseGuards(AuthGuard, RolesGuard)
  @RequireRoles('ADMIN', 'OWNER')
  async installUrl(@Req() req: AuthenticatedRequest) {
    const { slug } = this.requireApp();
    const state = jwt.sign(
      {
        sub: req.auth!.userId,
        orgId: req.auth!.organizationId,
        purpose: 'github-app-install',
      } satisfies InstallStatePayload,
      getJwtSecret(),
      { expiresIn: '10m', jwtid: randomBytes(12).toString('hex') },
    );
    return { url: buildAppInstallUrl(slug, state) };
  }

  @Get('callback')
  async callback(
    @Query('installation_id') installationIdRaw: string | undefined,
    @Query('setup_action') setupAction: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') githubError: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const fail = (reason: string) => {
      if (req.headers.accept?.includes('application/json')) {
        res.status(400).json({ ok: false, reason });
        return;
      }
      res.redirect(`${appRedirectUrl()}/scans/new?github=error&reason=${encodeURIComponent(reason)}`);
    };

    if (githubError) return fail('access_denied');
    if (!this.hasAppConfig()) return fail('config');
    if (!state) return fail('state');

    let payload: InstallStatePayload;
    try {
      const decoded = jwt.verify(state, getJwtSecret(), { algorithms: ['HS256'] });
      if (
        typeof decoded === 'string' ||
        decoded.purpose !== 'github-app-install' ||
        typeof decoded.sub !== 'string' ||
        typeof decoded.orgId !== 'string'
      ) {
        return fail('state');
      }
      payload = decoded as InstallStatePayload;
    } catch {
      return fail('state');
    }

    if (setupAction && !['install', 'update'].includes(setupAction)) {
      return fail('setup_action');
    }
    if (!installationIdRaw || !/^\d+$/.test(installationIdRaw)) return fail('invalid_installation');
    const installationId = installationIdRaw;

    const existingLink = await prisma.gitHubInstallation.findUnique({
      where: { installationId },
      select: { organizationId: true },
    });
    if (existingLink && existingLink.organizationId !== payload.orgId) {
      return fail('tenant_conflict');
    }

    // A valid membership is required to bind an installation to a Prooflayer organization.
    const membership = await prisma.membership.findFirst({
      where: { userId: payload.sub, organizationId: payload.orgId },
    });
    if (!membership || !['ADMIN', 'OWNER'].includes(membership.role)) {
      return fail('unauthorized');
    }

    try {
      const info = await getInstallation(installationId);
      if (info.suspended_at) return fail('suspended');
      if (hasWritePermissions(info.permissions)) return fail('permissions');

      const token = await createInstallationAccessToken(installationId);
      if (hasWritePermissions(token.permissions)) return fail('permissions');

      await this.installations.saveInstallation({
        installationId,
        organizationId: payload.orgId,
        connectedByUserId: payload.sub,
        accountLogin: info.account.login,
        accountType: info.account.type,
        accountAvatarUrl: info.account.avatar_url,
        htmlUrl: info.html_url,
        repositorySelection: info.repository_selection,
        permissions: info.permissions,
        encryptedAccessToken: encryptSensitiveString(token.token),
        tokenExpiresAt: new Date(token.expires_at),
      });

      await this.audit.log({
        organizationId: payload.orgId,
        userId: payload.sub,
        action: 'GITHUB_APP_CONNECTED',
        resourceType: 'GitHubInstallation',
        resourceId: installationId,
        metadata: { accountLogin: info.account.login, repositorySelection: info.repository_selection },
      });

      if (req.headers.accept?.includes('application/json')) {
        res.status(200).json({
          ok: true,
          installation: {
            installationId,
            accountLogin: info.account.login,
            repositorySelection: info.repository_selection,
          },
        });
        return;
      }
      res.redirect(
        `${appRedirectUrl()}/scans/new?github=connected&account=${encodeURIComponent(info.account.login)}`,
      );
    } catch (err) {
      if (err instanceof GitHubApiError) {
        if (err.isRateLimit) return fail('rate_limited');
        if (err.isNotFound || err.status === 401 || err.status === 403) return fail('invalid_installation');
        return fail('github_error');
      }
      return fail('github_error');
    }
  }

  private hasAppConfig(): boolean {
    return Boolean(getGitHubAppConfig()) && getGitHubAppRequiredEnvVars().length === 0;
  }

  @Get('repositories')
  @UseGuards(AuthGuard, RolesGuard)
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async repositories(
    @Req() req: AuthenticatedRequest,
    @Query('installationId') installationId: string | undefined,
    @Query('q') query: string | undefined,
    @Query('page') pageRaw: string | undefined,
  ) {
    if (!installationId) throw new BadRequestException('installationId is required');
    const accessToken = await this.installations.resolveAccessToken(
      installationId,
      req.auth!.organizationId,
    );
    const page = Math.max(1, Math.min(10, Number(pageRaw ?? 1) || 1));

    try {
      const result = await listInstallationRepositories(accessToken, { page, perPage: 100 });
      const needle = query?.trim().toLowerCase();
      const repos = result.repositories
        .filter((r) => !r.archived && !r.disabled)
        .filter((r) => !needle || r.full_name.toLowerCase().includes(needle))
        .map(safeRepo);
      return {
        repositories: repos,
        totalCount: result.totalCount,
        filteredCount: repos.length,
        page,
      };
    } catch (err) {
      return this.installations.translateApiError(err);
    }
  }

  @Get('repositories/:owner/:repo/branches')
  @UseGuards(AuthGuard, RolesGuard)
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async branches(
    @Req() req: AuthenticatedRequest,
    @Param('owner') owner: string,
    @Param('repo') repoParam: string,
    @Query('installationId') installationId: string | undefined,
  ) {
    if (!installationId) throw new BadRequestException('installationId is required');
    const repo = repoParam.replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
      throw new BadRequestException('Invalid repository name');
    }
    const accessToken = await this.installations.resolveAccessToken(
      installationId,
      req.auth!.organizationId,
    );

    try {
      const [metadata, branchList] = await Promise.all([
        getRepositoryMetadata(accessToken, owner, repo),
        listRepositoryBranches(accessToken, owner, repo),
      ]);
      return {
        repository: safeRepo(metadata),
        branches: branchList.map((b) => ({
          name: b.name,
          commitSha: b.commit.sha,
          protected: b.protected,
        })),
      };
    } catch (err) {
      return this.installations.translateApiError(err);
    }
  }

  @Delete('installations/:installationId')
  @UseGuards(AuthGuard, RolesGuard)
  @RequireRoles('ADMIN', 'OWNER')
  async disconnect(
    @Req() req: AuthenticatedRequest,
    @Param('installationId') installationId: string,
  ) {
    const installation = await this.installations.findActiveForOrganization(
      req.auth!.organizationId,
      installationId,
    );
    if (!installation) {
      throw new ForbiddenException('No active GitHub installation found for this organization');
    }

    if (installation.encryptedAccessToken) {
      try {
        await revokeInstallationToken(decryptSensitiveString(installation.encryptedAccessToken));
      } catch (err) {
        if (!(err instanceof GitHubApiError)) {
          // Local revocation must still succeed even if GitHub is unreachable.
        }
      }
    }

    await this.installations.markRevoked(installationId);
    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'GITHUB_APP_DISCONNECTED',
      resourceType: 'GitHubInstallation',
      resourceId: installationId,
    });
    return { ok: true };
  }

  @Post('webhook')
  async webhook(@Req() req: Request) {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody ?? JSON.stringify(req.body ?? {});
    const valid = verifyGitHubWebhookSignature(
      rawBody,
      req.header('x-hub-signature-256') ?? undefined,
      process.env.GITHUB_APP_WEBHOOK_SECRET,
    );
    if (!valid) throw new UnauthorizedException('Invalid GitHub webhook signature');

    const event = req.header('x-github-event');
    const payload = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as {
      action?: string;
      installation?: { id?: number; suspended_at?: string | null };
      repositories_removed?: Array<{ full_name?: string }>;
    };
    const installationId = payload.installation?.id ? String(payload.installation.id) : null;

    if (event === 'installation' && installationId) {
      if (payload.action === 'deleted') {
        await this.installations.markRevoked(installationId);
      } else if (payload.action === 'suspend') {
        await this.installations.markRevoked(installationId, { suspended: true });
      } else if (payload.action === 'unsuspend') {
        await prisma.gitHubInstallation.updateMany({
          where: { installationId, revokedAt: null },
          data: { suspendedAt: null },
        });
      }
    }

    if (event === 'installation_repositories' && installationId && payload.action === 'removed') {
      // Cached tokens stay valid, but GitHub's repository list is re-queried on every browse/scan.
      const linked = await prisma.gitHubInstallation.findUnique({
        where: { installationId },
        select: { organizationId: true },
      });
      if (linked) {
        await this.audit.log({
          organizationId: linked.organizationId,
          action: 'GITHUB_APP_REPOSITORIES_REMOVED',
          resourceType: 'GitHubInstallation',
          resourceId: installationId,
          metadata: { repositories: (payload.repositories_removed ?? []).map((r) => r.full_name ?? '') },
        });
      }
    }

    return { ok: true };
  }
}
