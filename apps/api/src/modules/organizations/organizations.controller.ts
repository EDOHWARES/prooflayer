import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { prisma } from '@prooflayer/database';
import { InviteMemberSchema, OrgRoleEnum } from '@prooflayer/shared';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { hashPassword } from '../../common/crypto.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';

@Controller('api/organizations')
@UseGuards(AuthGuard, RolesGuard)
export class OrganizationsController {
  constructor(private readonly audit: AuditService) {}

  @Get('current')
  async current(@Req() req: AuthenticatedRequest) {
    const org = await prisma.organization.findUniqueOrThrow({
      where: { id: req.auth!.organizationId },
    });
    return { organization: org, role: req.auth!.role };
  }

  @Patch('current')
  @RequireRoles('ADMIN', 'OWNER')
  async updateCurrent(
    @Req() req: AuthenticatedRequest,
    @Body() body: { name?: string; retentionDays?: number },
  ) {
    const org = await prisma.organization.update({
      where: { id: req.auth!.organizationId },
      data: {
        ...(body.name ? { name: body.name.trim().slice(0, 100) } : {}),
        ...(typeof body.retentionDays === 'number'
          ? { retentionDays: Math.max(1, Math.min(365, Math.floor(body.retentionDays))) }
          : {}),
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'ORG_UPDATED',
      resourceType: 'Organization',
      resourceId: org.id,
    });

    return { organization: org };
  }

  @Get('members')
  async listMembers(@Req() req: AuthenticatedRequest) {
    const members = await prisma.membership.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        user: { select: { id: true, email: true, name: true, createdAt: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return { members };
  }

  @Post('members')
  @RequireRoles('ADMIN', 'OWNER')
  async inviteMember(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(InviteMemberSchema)) body: { email: string; role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER' },
  ) {
    const email = body.email.toLowerCase().trim();
    let user = await prisma.user.findUnique({ where: { email } });
    let provisionedTemporaryAccount = false;

    if (!user) {
      user = await prisma.user.create({
        data: {
          email,
          name: email.split('@')[0] ?? 'Team Member',
          passwordHash: hashPassword(randomBytes(24).toString('hex')),
        },
      });
      provisionedTemporaryAccount = true;
    }

    const existing = await prisma.membership.findUnique({
      where: {
        userId_organizationId: {
          userId: user.id,
          organizationId: req.auth!.organizationId,
        },
      },
    });

    if (existing) {
      throw new ConflictException('User is already a member of this organization');
    }

    const membership = await prisma.membership.create({
      data: {
        userId: user.id,
        organizationId: req.auth!.organizationId,
        role: body.role,
      },
      include: {
        user: { select: { id: true, email: true, name: true } },
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'MEMBER_ADDED',
      resourceType: 'Membership',
      resourceId: membership.id,
      metadata: { invitedEmail: email, role: body.role },
    });

    return { membership, provisionedTemporaryAccount };
  }

  @Patch('members/:memberId')
  @RequireRoles('OWNER')
  async updateMemberRole(
    @Req() req: AuthenticatedRequest,
    @Param('memberId') memberId: string,
    @Body() body: { role: string },
  ) {
    const parsedRole = OrgRoleEnum.parse(body.role);
    const existing = await prisma.membership.findFirst({
      where: { id: memberId, organizationId: req.auth!.organizationId },
    });
    if (!existing) throw new NotFoundException('Membership not found');

    const updated = await prisma.membership.update({
      where: { id: memberId },
      data: { role: parsedRole },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'MEMBER_ROLE_UPDATED',
      resourceType: 'Membership',
      resourceId: memberId,
      metadata: { role: parsedRole },
    });

    return { membership: updated };
  }

  @Delete('members/:memberId')
  @RequireRoles('ADMIN', 'OWNER')
  async removeMember(@Req() req: AuthenticatedRequest, @Param('memberId') memberId: string) {
    const existing = await prisma.membership.findFirst({
      where: { id: memberId, organizationId: req.auth!.organizationId },
    });
    if (!existing) throw new NotFoundException('Membership not found');
    if (existing.userId === req.auth!.userId) {
      throw new ConflictException('You cannot remove your own membership');
    }

    await prisma.membership.delete({ where: { id: memberId } });
    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'MEMBER_REMOVED',
      resourceType: 'Membership',
      resourceId: memberId,
    });

    return { ok: true };
  }

  @Get('audit-logs')
  @RequireRoles('ADMIN', 'OWNER')
  async auditLogs(@Req() req: AuthenticatedRequest) {
    const logs = await prisma.auditLog.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: { user: { select: { email: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return { logs };
  }

  @Get('notifications')
  async notifications(@Req() req: AuthenticatedRequest) {
    const notifications = await prisma.notification.findMany({
      where: { organizationId: req.auth!.organizationId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return { notifications };
  }

  @Post('notifications/read-all')
  async markNotificationsRead(@Req() req: AuthenticatedRequest) {
    await prisma.notification.updateMany({
      where: { organizationId: req.auth!.organizationId, readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  }
}

