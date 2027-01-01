import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { prisma } from '@prooflayer/database';
import {
  encryptSensitiveString,
  getInstallation,
  getRepositoryMetadata,
  GitHubApiError,
  GitHubInstallationInfo,
  listAppInstallations,
  resolveInstallationAccessToken,
} from '@prooflayer/scanner-core';

export type ActiveGitHubInstallation = NonNullable<
  Awaited<ReturnType<GitHubInstallationService['findActiveForOrganization']>>
>;

@Injectable()
export class GitHubInstallationService {
  async findActiveForOrganization(organizationId: string, installationId?: string) {
    return prisma.gitHubInstallation.findFirst({
      where: {
        organizationId,
        ...(installationId ? { installationId } : {}),
        revokedAt: null,
        suspendedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listActiveForOrganization(organizationId: string) {
    return prisma.gitHubInstallation.findMany({
      where: { organizationId, revokedAt: null, suspendedAt: null },
      orderBy: [{ accountType: 'desc' }, { accountLogin: 'asc' }],
    });
  }

  /**
   * Reconciles ONLY installations already bound to this Prooflayer organization
   * against the GitHub App's installation list. Other customers' installations
   * returned by /app/installations are never exposed or persisted here.
   */
  async reconcileInstallations(organizationId: string): Promise<{
    installations: ActiveGitHubInstallation[];
    warning?: string;
  }> {
    const stored = await prisma.gitHubInstallation.findMany({
      where: { organizationId },
    });

    try {
      const remote = await listAppInstallations();
      const byId = new Map<string, GitHubInstallationInfo>(remote.map((i) => [String(i.id), i]));
      const now = new Date();

      for (const row of stored) {
        const info = byId.get(row.installationId);
        if (!info) {
          // Confirm deletion before revoking so truncated pagination never drops a live installation.
          try {
            await getInstallation(row.installationId);
          } catch (err) {
            if (err instanceof GitHubApiError && err.isNotFound && row.revokedAt === null) {
              await this.markRevoked(row.installationId);
            }
          }
          continue;
        }
        if (row.revokedAt !== null) continue; // Explicitly disconnected in Prooflayer.

        await prisma.gitHubInstallation.update({
          where: { id: row.id },
          data: {
            accountLogin: info.account.login,
            accountType: info.account.type || row.accountType,
            accountAvatarUrl: info.account.avatar_url ?? null,
            htmlUrl: info.html_url || row.htmlUrl,
            repositorySelection: info.repository_selection || row.repositorySelection,
            permissions: (info.permissions ?? row.permissions) as never,
            suspendedAt: info.suspended_at ? new Date(info.suspended_at) : null,
            lastSyncedAt: now,
          },
        });
      }
    } catch (err) {
      const warning =
        err instanceof GitHubApiError
          ? `GitHub installation status could not be refreshed: ${err.message}`
          : 'GitHub installation status could not be refreshed. Showing last known installations.';
      return { installations: await this.listActiveForOrganization(organizationId), warning };
    }

    return { installations: await this.listActiveForOrganization(organizationId) };
  }

  async resolveAccessToken(installationId: string, organizationId: string): Promise<string> {
    const installation = await this.findActiveForOrganization(organizationId, installationId);
    if (!installation) {
      throw new ForbiddenException('GitHub is not connected for this organization (or the installation was revoked).');
    }

    try {
      return await resolveInstallationAccessToken(installation, {
        onInvalidated: () => this.markRevoked(installationId),
        onRefreshed: async (issued) => {
          await prisma.gitHubInstallation.update({
            where: { id: installation.id },
            data: {
              encryptedAccessToken: encryptSensitiveString(issued.token),
              tokenExpiresAt: new Date(issued.expires_at),
              permissions: issued.permissions,
              repositorySelection: issued.repository_selection,
            },
          });
        },
      });
    } catch (err) {
      if (err instanceof GitHubApiError) {
        if (err.isNotFound) {
          await this.markRevoked(installationId);
          throw new ForbiddenException('GitHub installation was revoked. Reconnect GitHub to scan private repositories.');
        }
        return this.translateApiError(err);
      }
      throw err;
    }
  }

  /**
   * Finds the installation within this Prooflayer organization that is actually
   * authorized to access the requested repository. Personal installations only
   * cover a user's repositories; organization repositories require a separate
   * installation on that GitHub organization.
   */
  async resolveAccessTokenForRepository(
    organizationId: string,
    owner: string,
    repo: string,
    preferredInstallationId?: string,
  ): Promise<{
    installation: ActiveGitHubInstallation;
    accessToken: string;
    metadata: Awaited<ReturnType<typeof getRepositoryMetadata>>;
  }> {
    const active = await this.listActiveForOrganization(organizationId);
    if (active.length === 0) {
      throw new ForbiddenException(
        `No GitHub App installation is connected for this organization. Install Prooflayer on ${owner} to access this repository.`,
      );
    }

    const ordered = [...active].sort((a, b) => {
      const score = (i: ActiveGitHubInstallation) =>
        i.installationId === preferredInstallationId ? 3 : i.accountLogin.toLowerCase() === owner.toLowerCase() ? 2 : 1;
      return score(b) - score(a);
    });

    let lastError: unknown;
    for (const candidate of ordered) {
      try {
        const accessToken = await this.resolveAccessToken(candidate.installationId, organizationId);
        const metadata = await getRepositoryMetadata(accessToken, owner, repo);
        if (metadata.full_name.toLowerCase() === `${owner}/${repo}`.toLowerCase()) {
          return { installation: candidate, accessToken, metadata };
        }
      } catch (err) {
        lastError = err;
        continue;
      }
    }

    if (lastError instanceof GitHubApiError) {
      if (lastError.isRateLimit) return this.translateApiError(lastError);
      if (lastError.status === 403) {
        throw new ForbiddenException(
          `GitHub denied access to ${owner}/${repo}: ${lastError.message}. The repository may be excluded from installation access, pending organization administrator approval, or outside the installation's permissions. Configure repository access in GitHub or install Prooflayer on ${owner}.`,
        );
      }
    }

    throw new ForbiddenException(
      `${owner}/${repo} is not accessible through any connected GitHub installation for this organization. If it is an organization repository, install Prooflayer on ${owner} or grant the repository to an existing installation in GitHub.`,
    );
  }

  async saveInstallation(params: {
    installationId: string;
    organizationId: string;
    connectedByUserId: string;
    accountLogin: string;
    accountType: string;
    accountAvatarUrl?: string | null;
    htmlUrl?: string | null;
    repositorySelection: 'ALL' | 'SELECTED';
    permissions: Record<string, string>;
    encryptedAccessToken: string;
    tokenExpiresAt: Date;
  }): Promise<void> {
    const data = {
      organizationId: params.organizationId,
      connectedByUserId: params.connectedByUserId,
      accountLogin: params.accountLogin,
      accountType: params.accountType,
      accountAvatarUrl: params.accountAvatarUrl ?? null,
      htmlUrl: params.htmlUrl ?? null,
      repositorySelection: params.repositorySelection,
      permissions: params.permissions,
      encryptedAccessToken: params.encryptedAccessToken,
      tokenExpiresAt: params.tokenExpiresAt,
      suspendedAt: null,
      revokedAt: null,
      lastSyncedAt: new Date(),
    };
    await prisma.gitHubInstallation.upsert({
      where: { installationId: params.installationId },
      create: { installationId: params.installationId, ...data },
      update: data,
    });
  }

  async markRevoked(installationId: string, options: { suspended?: boolean } = {}): Promise<void> {
    const now = new Date();
    await prisma.gitHubInstallation.updateMany({
      where: { installationId },
      data: {
        ...(options.suspended ? { suspendedAt: now } : { revokedAt: now }),
        encryptedAccessToken: null,
        tokenExpiresAt: null,
      },
    });
  }

  async translateApiError(err: unknown): Promise<never> {
    if (err instanceof GitHubApiError) {
      if (err.isRateLimit) {
        throw new HttpException(
          { message: err.message, retryAfterSeconds: err.retryAfterSeconds ?? 60 },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (err.isNotFound || err.status === 401 || err.status === 403) {
        const message = err.message.includes('revoked')
          ? err.message
          : err.status === 403
            ? 'Repository is excluded from installation access, requires organization administrator approval, or the installation permissions are insufficient.'
            : 'Repository is not accessible to the connected GitHub installation (it may be excluded, transferred, or deleted).';
        throw new ForbiddenException(message);
      }
      if (err.status === 410) {
        throw new NotFoundException('GitHub resource is gone or the installation no longer has access.');
      }
      throw new HttpException({ message: err.message }, err.status < 400 || err.status > 599 ? 502 : err.status);
    }
    throw err;
  }
}
