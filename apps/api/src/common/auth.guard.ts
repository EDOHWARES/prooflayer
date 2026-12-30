import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { prisma } from '@prooflayer/database';
import { OrgRole } from '@prooflayer/shared';
import type { Request } from 'express';
import jwt from 'jsonwebtoken';
import { sha256Hex } from './crypto.js';

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  organizationId: string;
  role: OrgRole;
  authMethod: 'jwt' | 'api_key';
}

export interface AuthenticatedRequest extends Request {
  auth?: AuthContext;
}

export const ROLES_KEY = 'prooflayer_roles';
export const RequireRoles = (...roles: OrgRole[]) => SetMetadata(ROLES_KEY, roles);

const ROLE_WEIGHT: Record<OrgRole, number> = {
  VIEWER: 1,
  MEMBER: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function getJwtSecret(): string {
  return process.env.JWT_SECRET ?? 'change-me-in-production-32-bytes-minimum-secret-key';
}

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const apiKeyHeader = req.headers['x-api-key'];
    const authHeader = req.headers['authorization'];
    const cookieToken = (req.cookies as Record<string, string> | undefined)?.['prooflayer_token'];

    // 1. Check API Key (CLI / programmatic automation)
    const rawApiKey =
      typeof apiKeyHeader === 'string'
        ? apiKeyHeader.trim()
        : typeof authHeader === 'string' && authHeader.startsWith('Bearer pl_live_')
          ? authHeader.slice(7).trim()
          : null;

    if (rawApiKey) {
      const keyHash = sha256Hex(rawApiKey);
      const cred = await prisma.apiCredential.findUnique({
        where: { keyHash },
        include: {
          user: {
            include: {
              memberships: true,
            },
          },
        },
      });

      if (!cred || cred.revokedAt || (cred.expiresAt && cred.expiresAt < new Date())) {
        throw new UnauthorizedException('Invalid or expired API credential');
      }

      const membership = cred.user.memberships.find((m) => m.organizationId === cred.organizationId);
      if (!membership) {
        throw new ForbiddenException('API credential organization membership no longer exists');
      }

      await prisma.apiCredential.update({
        where: { id: cred.id },
        data: { lastUsedAt: new Date() },
      });

      req.auth = {
        userId: cred.user.id,
        email: cred.user.email,
        name: cred.user.name,
        organizationId: cred.organizationId,
        role: membership.role as OrgRole,
        authMethod: 'api_key',
      };
      return true;
    }

    // 2. Check JWT Bearer or HTTP-only Cookie
    const token =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : cookieToken;

    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }

    try {
      const decoded = jwt.verify(token, getJwtSecret()) as {
        sub: string;
        orgId: string;
        email: string;
      };

      const membership = await prisma.membership.findUnique({
        where: {
          userId_organizationId: {
            userId: decoded.sub,
            organizationId: decoded.orgId,
          },
        },
        include: { user: true },
      });

      if (!membership) {
        throw new UnauthorizedException('Session membership invalid');
      }

      req.auth = {
        userId: membership.user.id,
        email: membership.user.email,
        name: membership.user.name,
        organizationId: membership.organizationId,
        role: membership.role as OrgRole,
        authMethod: 'jwt',
      };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired session token');
    }
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<OrgRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) {
      return true;
    }
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.auth) {
      throw new UnauthorizedException('Authentication required');
    }
    const userWeight = ROLE_WEIGHT[req.auth.role] ?? 0;
    const minRequired = Math.min(...required.map((r) => ROLE_WEIGHT[r]));
    if (userWeight < minRequired) {
      throw new ForbiddenException(`Insufficient permissions (requires ${required.join(' or ')})`);
    }
    return true;
  }
}

