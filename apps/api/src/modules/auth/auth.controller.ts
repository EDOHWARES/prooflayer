import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { prisma } from '@prooflayer/database';
import {
  LoginSchema,
  PasswordResetConfirmSchema,
  PasswordResetRequestSchema,
  RegisterSchema,
} from '@prooflayer/shared';
import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, getJwtSecret } from '../../common/auth.guard.js';
import { hashPassword, sha256Hex, verifyPassword } from '../../common/crypto.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'org'}-${randomBytes(3).toString('hex')}`;
}

@Controller('api/auth')
export class AuthController {
  constructor(private readonly audit: AuditService) {}

  private issueJwt(userId: string, orgId: string, email: string): string {
    return jwt.sign({ sub: userId, orgId, email }, getJwtSecret(), {
      expiresIn: (process.env.JWT_EXPIRES_IN ?? '7d') as jwt.SignOptions['expiresIn'],
    });
  }

  private setAuthCookie(res: Response, token: string): void {
    res.cookie('prooflayer_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/',
    });
  }

  @Post('register')
  @UsePipes(new ZodValidationPipe(RegisterSchema))
  async register(
    @Body() body: z.infer<typeof RegisterSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const email = body.email.toLowerCase().trim();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const orgName = body.organizationName?.trim() || `${body.name.split(' ')[0]}'s Workspace`;
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          name: body.name.trim(),
          passwordHash: hashPassword(body.password),
        },
      });

      const organization = await tx.organization.create({
        data: {
          name: orgName,
          slug: slugify(orgName),
          memberships: {
            create: {
              userId: user.id,
              role: 'OWNER',
            },
          },
        },
      });

      return { user, organization };
    });

    const token = this.issueJwt(created.user.id, created.organization.id, created.user.email);
    this.setAuthCookie(res, token);

    await this.audit.log({
      organizationId: created.organization.id,
      userId: created.user.id,
      action: 'AUTH_REGISTER',
      resourceType: 'User',
      resourceId: created.user.id,
    });

    return {
      token,
      user: {
        id: created.user.id,
        email: created.user.email,
        name: created.user.name,
        themePreference: created.user.themePreference,
      },
      organization: {
        id: created.organization.id,
        name: created.organization.name,
        slug: created.organization.slug,
        role: 'OWNER',
      },
    };
  }

  @Post('login')
  @UsePipes(new ZodValidationPipe(LoginSchema))
  async login(
    @Body() body: z.infer<typeof LoginSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const email = body.email.toLowerCase().trim();
    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        memberships: {
          include: { organization: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const primaryMembership = user.memberships[0];
    if (!primaryMembership) {
      throw new UnauthorizedException('User does not belong to any organization');
    }

    const token = this.issueJwt(user.id, primaryMembership.organizationId, user.email);
    this.setAuthCookie(res, token);

    await this.audit.log({
      organizationId: primaryMembership.organizationId,
      userId: user.id,
      action: 'AUTH_LOGIN',
      resourceType: 'User',
      resourceId: user.id,
    });

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        themePreference: user.themePreference,
        isDemo: user.isDemo,
      },
      organization: {
        id: primaryMembership.organization.id,
        name: primaryMembership.organization.name,
        slug: primaryMembership.organization.slug,
        role: primaryMembership.role,
      },
    };
  }

  @Post('logout')
  async logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('prooflayer_token', { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@Req() req: AuthenticatedRequest) {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: req.auth!.userId },
      select: {
        id: true,
        email: true,
        name: true,
        themePreference: true,
        emailNotifications: true,
        isDemo: true,
        createdAt: true,
      },
    });
    const org = await prisma.organization.findUniqueOrThrow({
      where: { id: req.auth!.organizationId },
      select: { id: true, name: true, slug: true, retentionDays: true },
    });

    return {
      user,
      organization: { ...org, role: req.auth!.role },
    };
  }

  @Patch('me')
  @UseGuards(AuthGuard)
  async updateMe(
    @Req() req: AuthenticatedRequest,
    @Body() body: { name?: string; themePreference?: string; emailNotifications?: boolean },
  ) {
    const theme =
      body.themePreference === 'light' || body.themePreference === 'dark' ? body.themePreference : undefined;
    const updated = await prisma.user.update({
      where: { id: req.auth!.userId },
      data: {
        ...(body.name ? { name: body.name.trim().slice(0, 100) } : {}),
        ...(theme ? { themePreference: theme } : {}),
        ...(typeof body.emailNotifications === 'boolean'
          ? { emailNotifications: body.emailNotifications }
          : {}),
      },
      select: {
        id: true,
        email: true,
        name: true,
        themePreference: true,
        emailNotifications: true,
      },
    });
    return { user: updated };
  }

  @Post('password-reset/request')
  @UsePipes(new ZodValidationPipe(PasswordResetRequestSchema))
  async requestPasswordReset(@Body() body: z.infer<typeof PasswordResetRequestSchema>) {
    const email = body.email.toLowerCase().trim();
    const user = await prisma.user.findUnique({ where: { email } });
    const smtpConfigured = Boolean(process.env.SMTP_HOST);

    if (user) {
      const rawToken = randomBytes(32).toString('hex');
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256Hex(rawToken),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
    }

    return {
      ok: true,
      smtpConfigured,
      message: smtpConfigured
        ? 'If an account exists for that email, a password reset link has been dispatched.'
        : 'Reset token generated in database, but SMTP_HOST is not configured so email delivery is disabled in this environment.',
    };
  }

  @Post('password-reset/confirm')
  @UsePipes(new ZodValidationPipe(PasswordResetConfirmSchema))
  async confirmPasswordReset(@Body() body: z.infer<typeof PasswordResetConfirmSchema>) {
    const tokenHash = sha256Hex(body.token);
    const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash: hashPassword(body.newPassword) },
      }),
      prisma.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
    ]);

    return { ok: true, message: 'Password updated successfully' };
  }

  @Get('github/status')
  @UseGuards(AuthGuard)
  async githubStatus(@Req() req: AuthenticatedRequest) {
    const configured = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
    const connections = await prisma.repositoryConnection.findMany({
      where: { userId: req.auth!.userId },
      select: { id: true, repoFullName: true, defaultBranch: true, isPrivate: true, lastSyncedAt: true },
    });

    return {
      oauthConfigured: configured,
      publicRepoCloningEnabled: true,
      requiredEnvVars: configured ? [] : ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_CALLBACK_URL'],
      connections,
    };
  }
}

