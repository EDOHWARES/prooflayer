import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Prisma, prisma } from '@prooflayer/database';
import { UpdateFindingStatusSchema } from '@prooflayer/shared';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';

@Controller('api/findings')
@UseGuards(AuthGuard, RolesGuard)
export class FindingsController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  async list(
    @Req() req: AuthenticatedRequest,
    @Query('projectId') projectId?: string,
    @Query('scanId') scanId?: string,
    @Query('severity') severity?: string,
    @Query('category') category?: string,
    @Query('confidence') confidence?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('sortBy') sortBy = 'lastDetectedAt',
    @Query('sortOrder') sortOrder = 'desc',
    @Query('page') pageRaw = '1',
    @Query('limit') limitRaw = '25',
  ) {
    const page = Math.max(1, Number(pageRaw) || 1);
    const limit = Math.min(100, Math.max(1, Number(limitRaw) || 25));

    const where: Prisma.SecurityIssueWhereInput = {
      project: { organizationId: req.auth!.organizationId },
      ...(projectId ? { projectId } : {}),
      ...(severity ? { severity: severity as Prisma.EnumSeverityFilter } : {}),
      ...(category ? { category: category as Prisma.EnumFindingCategoryFilter } : {}),
      ...(confidence ? { confidence: confidence as Prisma.EnumConfidenceFilter } : {}),
      ...(status ? { status: status as Prisma.EnumFindingStatusFilter } : {}),
      ...(scanId ? { occurrences: { some: { scanId } } } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { description: { contains: search, mode: 'insensitive' } },
              { filePath: { contains: search, mode: 'insensitive' } },
              { url: { contains: search, mode: 'insensitive' } },
              { ruleId: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const allowedSort = ['lastDetectedAt', 'firstDetectedAt', 'severity', 'title', 'status'];
    const orderField = allowedSort.includes(sortBy) ? sortBy : 'lastDetectedAt';
    const orderDir = sortOrder === 'asc' ? 'asc' : 'desc';

    const [total, findings] = await Promise.all([
      prisma.securityIssue.count({ where }),
      prisma.securityIssue.findMany({
        where,
        include: {
          project: { select: { id: true, name: true } },
          aiRemediation: {
            select: { id: true, summary: true, isDeterministicFallback: true, provider: true },
          },
          _count: { select: { occurrences: true } },
        },
        orderBy: { [orderField]: orderDir },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      findings,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  @Get(':id')
  async getOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const issue = await prisma.securityIssue.findFirst({
      where: {
        id,
        project: { organizationId: req.auth!.organizationId },
      },
      include: {
        project: { select: { id: true, name: true, repositoryUrl: true, liveUrl: true } },
        aiRemediation: true,
        checklistItems: true,
        occurrences: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            scan: {
              select: { id: true, createdAt: true, sourceType: true, assessmentType: true, branch: true, commitSha: true },
            },
            evidence: true,
          },
        },
      },
    });
    if (!issue) throw new NotFoundException('Finding not found');
    return { finding: issue };
  }

  @Patch(':id/status')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async updateStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateFindingStatusSchema)) body: z.infer<typeof UpdateFindingStatusSchema>,
  ) {
    const existing = await prisma.securityIssue.findFirst({
      where: { id, project: { organizationId: req.auth!.organizationId } },
    });
    if (!existing) throw new NotFoundException('Finding not found');

    const updated = await prisma.securityIssue.update({
      where: { id },
      data: {
        status: body.status,
        statusNote: body.note?.trim() || null,
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'FINDING_STATUS_UPDATED',
      resourceType: 'SecurityIssue',
      resourceId: id,
      metadata: { previousStatus: existing.status, newStatus: body.status },
    });

    return { finding: updated };
  }
}

