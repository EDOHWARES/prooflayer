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
  GitHubApiError,
  resolveInstallationAccessToken,
} from '@prooflayer/scanner-core';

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
      if (err.isNotFound || err.status === 403 || err.status === 401) {
        throw new ForbiddenException(
          err.message.includes('revoked')
            ? err.message
            : 'Repository is not accessible to the connected GitHub installation.',
        );
      }
      if (err.isRateLimit) {
        throw new HttpException(
          { message: err.message, retryAfterSeconds: err.retryAfterSeconds ?? 60 },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (err.status === 410) {
        throw new NotFoundException('GitHub resource is gone or the installation no longer has access.');
      }
      throw new HttpException({ message: err.message }, err.status < 400 || err.status > 599 ? 502 : err.status);
    }
    throw err;
  }
}
