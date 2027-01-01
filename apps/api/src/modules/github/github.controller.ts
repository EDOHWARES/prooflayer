import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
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
  getRepositoryMetadata,
  GitHubApiError,
  GitHubRepoSummary,
  hasWritePermissions,
  listInstallationRepositoriesAllPages,
  listRepositoryBranchesAllPages,
  revokeInstallationToken,
  verifyGitHubWebhookSignature,
} from '@prooflayer/scanner-core';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, getJwtSecret, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { ActiveGitHubInstallation, GitHubInstallationService } from '../../common/github-installation.service.js';

interface InstallStatePayload {
  sub: string;
  orgId: string;
  purpose: 'github-app-install';
}

function appRedirectUrl(): string {
  return (process.env.APP_URL ?? 'http://localhost:3100').replace(/\/$/, '');
}

function safeRepo(
  repo: GitHubRepoSummary,
  installation?: ActiveGitHubInstallation | null,
  installationIds: string[] = [],
) {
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
    ownerType: repo.owner?.type ?? installation?.accountType ?? 'Organization',
    ownerAvatarUrl: repo.owner?.avatar_url ?? installation?.accountAvatarUrl ?? null,
    archived: Boolean(repo.archived),
    disabled: Boolean(repo.disabled),
    // Installation association: the installation that authorized this repo, plus
    // any other connected installations that can also access it.
    installationId: installation?.installationId ?? null,
    installationIds,
    installationAccount: installation?.accountLogin ?? null,
    installationAccountType: installation?.accountType ?? null,
    configureUrl: installation?.htmlUrl ?? null,
  };
}

function safeInstallation(item: ActiveGitHubInstallation) {
  return {
    id: item.id,
    installationId: item.installationId,
    accountLogin: item.accountLogin,
    accountType: item.accountType,
    accountAvatarUrl: item.accountAvatarUrl,
    htmlUrl: item.htmlUrl,
    configureUrl: item.htmlUrl,
    repositorySelection: item.repositorySelection,
    permissions: item.permissions,
    connectedAt: item.createdAt,
    lastSyncedAt: item.lastSyncedAt,
  };
}

function errorReason(err: unknown): { reason: string; message: string; status?: number; retryAfterSeconds?: number } {
  if (err instanceof ForbiddenException) {
    const resp = err.getResponse();
    const message = typeof resp === 'string' ? resp : String((resp as { message?: unknown })?.message ?? err.message);
    return { reason: message.includes('revoked') ? 'REVOKED' : 'FORBIDDEN', message, status: 403 };
  }
  if (err instanceof GitHubApiError) {
    return {
      reason: err.isRateLimit ? 'RATE_LIMIT' : err.isNotFound ? 'NOT_FOUND' : 'GITHUB_ERROR',
      message: err.message,
      status: err.status,
      retryAfterSeconds: err.retryAfterSeconds,
    };
  }
  const maybeStatus = (err as { status?: number })?.status;
  const message = err instanceof Error ? err.message : 'Unknown GitHub API error';
  return {
    reason: maybeStatus === 429 ? 'RATE_LIMIT' : 'GITHUB_ERROR',
    message,
    status: maybeStatus,
    retryAfterSeconds: (err as { retryAfterSeconds?: number })?.retryAfterSeconds,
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

  private hasAppConfig(): boolean {
    return Boolean(getGitHubAppConfig()) && getGitHubAppRequiredEnvVars().length === 0;
  }

  @Get('status')
  @UseGuards(AuthGuard)
  async status(@Req() req: AuthenticatedRequest, @Query('refresh') refresh?: string) {
    const missing = getGitHubAppRequiredEnvVars();
    const synced =
      refresh === 'false'
        ? { installations: await this.installations.listActiveForOrganization(req.auth!.organizationId) }
        : await this.installations.reconcileInstallations(req.auth!.organizationId);

    return {
      configured: missing.length === 0,
      requiredEnvVars: missing,
      appSlug: process.env.GITHUB_APP_SLUG?.trim() ?? null,
      setupUrl:
        process.env.GITHUB_APP_CALLBACK_URL?.trim() ||
        `${(process.env.API_PUBLIC_URL ?? 'http://localhost:4100').replace(/\/$/, '')}/api/github/callback`,
      webhookConfigured: Boolean(process.env.GITHUB_APP_WEBHOOK_SECRET?.trim()),
      publicRepoCloningEnabled: true,
      reconciliationWarning: synced.warning ?? null,
      installations: synced.installations.map(safeInstallation),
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
        metadata: { accountLogin: info.account.login, accountType: info.account.type, repositorySelection: info.repository_selection },
      });

      if (req.headers.accept?.includes('application/json')) {
        res.status(200).json({
          ok: true,
          installation: {
            installationId,
            accountLogin: info.account.login,
            accountType: info.account.type,
            repositorySelection: info.repository_selection,
          },
        });
        return;
      }
      const redirect = new URL('/scans/new', appRedirectUrl());
      redirect.searchParams.set('github', 'connected');
      redirect.searchParams.set('account', info.account.login);
      redirect.searchParams.set('installationId', installationId);
      res.redirect(redirect.toString());
    } catch (err) {
      if (err instanceof GitHubApiError) {
        if (err.isRateLimit) return fail('rate_limited');
        if (err.isNotFound || err.status === 401 || err.status === 403) return fail('invalid_installation');
        return fail('github_error');
      }
      return fail('github_error');
    }
  }

  /**
   * Unified repository discovery across ALL GitHub App installations connected
   * to the authenticated user's Prooflayer organization (personal + multiple
   * organizations). GitHub App installation access is the source of truth.
   */
  @Get('repositories')
  @UseGuards(AuthGuard, RolesGuard)
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async repositories(
    @Req() req: AuthenticatedRequest,
    @Query('installationId') installationId: string | undefined,
    @Query('q') query: string | undefined,
    @Query('page') pageRaw: string | undefined,
    @Query('perPage') perPageRaw: string | undefined,
    @Query('refresh') refresh: string | undefined,
  ) {
    const organizationId = req.auth!.organizationId;
    const page = Math.max(1, Math.min(50, Number(pageRaw ?? 1) || 1));
    const perPage = Math.max(1, Math.min(100, Number(perPageRaw ?? 100) || 100));
    const needle = query?.trim().toLowerCase();

    let targets: ActiveGitHubInstallation[];
    let reconciliationWarning: string | null = null;
    if (installationId) {
      const single = await this.installations.findActiveForOrganization(organizationId, installationId);
      if (!single) {
        throw new ForbiddenException(
          'This GitHub installation is not connected to your Prooflayer organization (or was revoked/suspended).',
        );
      }
      targets = [single];
    } else if (refresh === 'true') {
      const synced = await this.installations.reconcileInstallations(organizationId);
      targets = synced.installations;
      reconciliationWarning = synced.warning ?? null;
    } else {
      targets = await this.installations.listActiveForOrganization(organizationId);
    }

    if (targets.length === 0) {
      return {
        repositories: [],
        totalCount: 0,
        filteredCount: 0,
        page,
        perPage,
        hasMore: false,
        truncated: false,
        installations: [],
        errors: [
          {
            reason: 'NO_INSTALLATION',
            accountLogin: null,
            accountType: null,
            configureUrl: null,
            message: 'No GitHub App installation is connected. Install Prooflayer on your personal account or an organization to discover repositories.',
          },
        ],
        reconciliationWarning,
      };
    }

    const byFullName = new Map<string, ReturnType<typeof safeRepo>>();
    const errors: Array<Record<string, unknown>> = [];
    let truncated = false;

    for (const target of targets) {
      try {
        const accessToken = await this.installations.resolveAccessToken(target.installationId, organizationId);
        const result = await listInstallationRepositoriesAllPages(accessToken);
        if (result.truncated) truncated = true;
        for (const repo of result.repositories) {
          if (repo.archived || repo.disabled) continue;
          const key = repo.full_name.toLowerCase();
          const existing = byFullName.get(key);
          if (existing) {
            if (!existing.installationIds.includes(target.installationId)) {
              existing.installationIds.push(target.installationId);
            }
            continue;
          }
          byFullName.set(key, safeRepo(repo, target, [target.installationId]));
        }
      } catch (err) {
        const info = errorReason(err);
        errors.push({
          installationId: target.installationId,
          accountLogin: target.accountLogin,
          accountType: target.accountType,
          configureUrl: target.htmlUrl,
          ...info,
        });
      }
    }

    if (byFullName.size === 0 && errors.length === targets.length) {
      const first = errors[0]!;
      if (first.status === 429) {
        throw new HttpException(
          { message: String(first.message), retryAfterSeconds: first.retryAfterSeconds ?? 60 },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new ForbiddenException(String(first.message));
    }

    const accessibleCount = byFullName.size;
    const filtered = Array.from(byFullName.values())
      .filter((r) => !needle || r.fullName.toLowerCase().includes(needle) || (r.description ?? '').toLowerCase().includes(needle))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, undefined, { sensitivity: 'base' }));

    const start = (page - 1) * perPage;
    return {
      repositories: filtered.slice(start, start + perPage),
      totalCount: accessibleCount,
      filteredCount: filtered.length,
      page,
      perPage,
      hasMore: start + perPage < filtered.length,
      truncated,
      installations: targets.map(safeInstallation),
      errors,
      reconciliationWarning,
    };
  }

  @Get('repositories/:owner/:repo/branches')
  @UseGuards(AuthGuard, RolesGuard)
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async branches(
    @Req() req: AuthenticatedRequest,
    @Param('owner') owner: string,
    @Param('repo') repoParam: string,
    @Query('installationId') installationId: string | undefined,
    @Query('q') branchQuery: string | undefined,
    @Query('page') pageRaw: string | undefined,
  ) {
    const repo = repoParam.replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
      throw new BadRequestException('Invalid repository name');
    }

    const organizationId = req.auth!.organizationId;
    let installation: ActiveGitHubInstallation;
    let accessToken: string;
    let metadata: Awaited<ReturnType<typeof getRepositoryMetadata>>;

    try {
      if (installationId) {
        installation = (await this.installations.findActiveForOrganization(organizationId, installationId))!;
        if (!installation) {
          throw new ForbiddenException('This GitHub installation is not connected to your Prooflayer organization.');
        }
        accessToken = await this.installations.resolveAccessToken(installationId, organizationId);
        metadata = await getRepositoryMetadata(accessToken, owner, repo);
      } else {
        const resolved = await this.installations.resolveAccessTokenForRepository(organizationId, owner, repo);
        installation = resolved.installation;
        accessToken = resolved.accessToken;
        metadata = resolved.metadata;
      }
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      return this.installations.translateApiError(err);
    }

    try {
      const result = await listRepositoryBranchesAllPages(accessToken, owner, repo);
      const needle = branchQuery?.trim().toLowerCase();
      const allBranches = result.branches
        .filter((b) => !needle || b.name.toLowerCase().includes(needle))
        .map((b) => ({ name: b.name, commitSha: b.commit.sha, protected: b.protected }));
      const page = Math.max(1, Math.min(50, Number(pageRaw ?? 1) || 1));
      const perPage = 100;
      return {
        repository: safeRepo(metadata, installation, [installation.installationId]),
        installationId: installation.installationId,
        accountLogin: installation.accountLogin,
        accountType: installation.accountType,
        configureUrl: installation.htmlUrl,
        branches: allBranches.slice((page - 1) * perPage, page * perPage),
        totalCount: allBranches.length,
        page,
        hasMore: page * perPage < allBranches.length,
        truncated: result.truncated,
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
      } catch {
        // Local revocation must still succeed even if GitHub is unreachable.
      }
    }

    await this.installations.markRevoked(installationId);
    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'GITHUB_APP_DISCONNECTED',
      resourceType: 'GitHubInstallation',
      resourceId: installationId,
      metadata: { accountLogin: installation.accountLogin },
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
      repository_selection?: string;
      repositories_added?: Array<{ full_name?: string }>;
      repositories_removed?: Array<{ full_name?: string }>;
    };
    const installationId = payload.installation?.id ? String(payload.installation.id) : null;
    if (!installationId) return { ok: true };

    if (event === 'installation') {
      if (payload.action === 'deleted') {
        await this.installations.markRevoked(installationId);
      } else if (payload.action === 'suspend') {
        await this.installations.markRevoked(installationId, { suspended: true });
      } else if (payload.action === 'unsuspend') {
        await prisma.gitHubInstallation.updateMany({
          where: { installationId, revokedAt: null },
          data: { suspendedAt: null, lastSyncedAt: new Date() },
        });
      } else if (payload.action === 'new_permissions_accepted') {
        await prisma.gitHubInstallation.updateMany({
          where: { installationId, revokedAt: null },
          data: { lastSyncedAt: null },
        });
      }
      // NOTE: `created` intentionally does NOT bind an installation to a tenant.
      // Binding requires the state-signed setup URL callback so a third party
      // cannot attach their installation to another customer's workspace.
    }

    if (event === 'installation_repositories' && payload.action) {
      const linked = await prisma.gitHubInstallation.findUnique({
        where: { installationId },
        select: { organizationId: true },
      });
      if (linked) {
        if (
          (payload.action === 'added' || payload.action === 'removed') &&
          (payload.repository_selection === 'ALL' || payload.repository_selection === 'SELECTED')
        ) {
          await prisma.gitHubInstallation.updateMany({
            where: { installationId, revokedAt: null },
            data: { repositorySelection: payload.repository_selection, lastSyncedAt: null },
          });
        }
        await this.audit.log({
          organizationId: linked.organizationId,
          action: 'GITHUB_APP_REPOSITORIES_UPDATED',
          resourceType: 'GitHubInstallation',
          resourceId: installationId,
          metadata: {
            action: payload.action,
            added: (payload.repositories_added ?? []).map((r) => r.full_name ?? ''),
            removed: (payload.repositories_removed ?? []).map((r) => r.full_name ?? ''),
          },
        });
      }
    }

    return { ok: true };
  }
}
