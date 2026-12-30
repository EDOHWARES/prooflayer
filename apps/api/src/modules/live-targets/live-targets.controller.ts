import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { prisma } from '@prooflayer/database';
import { resolveAndVerifyPublicHost, safeFetchExternal } from '@prooflayer/scanner-core';
import {
  CreateLiveTargetSchema,
  GrantAuthorizationSchema,
  validateExternalTargetUrl,
} from '@prooflayer/shared';
import { randomBytes } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';

@Controller('api/live-targets')
@UseGuards(AuthGuard, RolesGuard)
export class LiveTargetsController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest, @Query('projectId') projectId?: string) {
    const targets = await prisma.projectTarget.findMany({
      where: {
        project: { organizationId: req.auth!.organizationId },
        ...(projectId ? { projectId } : {}),
      },
      include: {
        project: { select: { id: true, name: true } },
        authorizations: {
          orderBy: { grantedAt: 'desc' },
          take: 5,
        },
        _count: { select: { scans: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return { targets };
  }

  @Post()
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async create(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(CreateLiveTargetSchema)) body: z.infer<typeof CreateLiveTargetSchema>,
  ) {
    const project = await prisma.project.findFirst({
      where: { id: body.projectId, organizationId: req.auth!.organizationId },
    });
    if (!project) throw new NotFoundException('Project not found');

    const urlCheck = validateExternalTargetUrl(body.url);
    if (!urlCheck.valid) {
      throw new BadRequestException(urlCheck.reason);
    }

    const token = `prooflayer-verify=${randomBytes(16).toString('hex')}`;
    const target = await prisma.projectTarget.create({
      data: {
        projectId: project.id,
        label: body.label?.trim() || urlCheck.url.hostname,
        url: urlCheck.url.toString(),
        hostname: urlCheck.url.hostname,
        verificationMethod: body.verificationMethod,
        verificationToken: token,
        verificationStatus: 'PENDING',
        allowedPaths: body.allowedPaths,
        excludedPaths: body.excludedPaths,
        requestsPerSecond: body.requestsPerSecond,
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'LIVE_TARGET_CREATED',
      resourceType: 'ProjectTarget',
      resourceId: target.id,
      metadata: { url: target.url, hostname: target.hostname },
    });

    return {
      target,
      verificationInstructions: {
        DNS_TXT: `Add TXT record on _prooflayer.${target.hostname} (or apex) with value: ${token}`,
        WELL_KNOWN_FILE: `Host plain text file at ${urlCheck.url.origin}/.well-known/prooflayer-verify.txt containing: ${token}`,
        META_TAG: `Add <meta name="prooflayer-verification" content="${token}"> in ${urlCheck.url.origin}/`,
      },
    };
  }

  @Post(':id/verify')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async verify(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const target = await prisma.projectTarget.findFirst({
      where: { id, project: { organizationId: req.auth!.organizationId } },
    });
    if (!target) throw new NotFoundException('Live target not found');

    let verified = false;
    let detail = '';

    try {
      await resolveAndVerifyPublicHost(target.hostname);

      if (target.verificationMethod === 'DNS_TXT') {
        const candidates = [`_prooflayer.${target.hostname}`, target.hostname];
        for (const host of candidates) {
          try {
            const records = await resolveTxt(host);
            if (records.flat().some((entry) => entry.includes(target.verificationToken))) {
              verified = true;
              detail = `Verified via DNS TXT record on ${host}`;
              break;
            }
          } catch {
            // try next candidate
          }
        }
        if (!verified) {
          detail = `Token ${target.verificationToken} not found in DNS TXT records for _prooflayer.${target.hostname} or ${target.hostname}`;
        }
      } else if (target.verificationMethod === 'WELL_KNOWN_FILE') {
        const origin = new URL(target.url).origin;
        const wellKnownUrl = `${origin}/.well-known/prooflayer-verify.txt`;
        const res = await safeFetchExternal(wellKnownUrl, { timeoutMs: 8000 });
        if (res.status === 200 && res.bodyText.includes(target.verificationToken)) {
          verified = true;
          detail = `Verified via ${wellKnownUrl}`;
        } else {
          detail = `Expected HTTP 200 containing ${target.verificationToken} at ${wellKnownUrl} (received HTTP ${res.status})`;
        }
      } else {
        const res = await safeFetchExternal(target.url, { timeoutMs: 8000 });
        if (res.status === 200 && res.bodyText.includes(target.verificationToken)) {
          verified = true;
          detail = `Verified via HTML meta tag on ${target.url}`;
        } else {
          detail = `Verification meta token not found in HTML response from ${target.url}`;
        }
      }
    } catch (err) {
      detail = err instanceof Error ? err.message : String(err);
    }

    const updated = await prisma.projectTarget.update({
      where: { id: target.id },
      data: {
        verificationStatus: verified ? 'VERIFIED' : 'FAILED',
        verifiedAt: verified ? new Date() : null,
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: verified ? 'LIVE_TARGET_VERIFIED' : 'LIVE_TARGET_VERIFICATION_FAILED',
      resourceType: 'ProjectTarget',
      resourceId: target.id,
      metadata: { detail },
    });

    return { verified, detail, target: updated };
  }

  @Post(':id/authorizations')
  @RequireRoles('ADMIN', 'OWNER', 'MEMBER')
  async grantAuthorization(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(GrantAuthorizationSchema)) body: z.infer<typeof GrantAuthorizationSchema>,
  ) {
    const target = await prisma.projectTarget.findFirst({
      where: { id, project: { organizationId: req.auth!.organizationId } },
    });
    if (!target) throw new NotFoundException('Live target not found');

    if (
      (body.assessmentLevel === 'LIVE_CONTROLLED_DAST' || body.assessmentLevel === 'LIVE_AUTHENTICATED') &&
      target.verificationStatus !== 'VERIFIED'
    ) {
      throw new BadRequestException(
        'Domain ownership verification must succeed before authorizing controlled dynamic or authenticated testing',
      );
    }

    const expiresAt = new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000);
    const record = await prisma.authorizationRecord.create({
      data: {
        targetId: target.id,
        grantedByUserId: req.auth!.userId,
        assessmentLevel: body.assessmentLevel,
        scopeNotes: body.scopeNotes.trim(),
        confirmedOwnership: true,
        expiresAt,
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'LIVE_AUTHORIZATION_GRANTED',
      resourceType: 'AuthorizationRecord',
      resourceId: record.id,
      metadata: {
        targetId: target.id,
        assessmentLevel: body.assessmentLevel,
        expiresAt: expiresAt.toISOString(),
      },
    });

    return { authorization: record };
  }

  @Post(':id/authorizations/:authId/revoke')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async revokeAuthorization(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('authId') authId: string,
  ) {
    const existing = await prisma.authorizationRecord.findFirst({
      where: {
        id: authId,
        targetId: id,
        target: { project: { organizationId: req.auth!.organizationId } },
      },
    });
    if (!existing) throw new NotFoundException('Authorization record not found');

    const updated = await prisma.authorizationRecord.update({
      where: { id: authId },
      data: { revokedAt: new Date() },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'LIVE_AUTHORIZATION_REVOKED',
      resourceType: 'AuthorizationRecord',
      resourceId: authId,
    });

    return { authorization: updated };
  }
}

