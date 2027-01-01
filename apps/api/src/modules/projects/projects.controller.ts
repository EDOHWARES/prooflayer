import {
  Body,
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
import { compareScanSnapshots, type ScanIssueSnapshot } from '@prooflayer/findings';
import { CreateProjectSchema, UpdateProjectSchema } from '@prooflayer/shared';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';

function makeProjectSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'project'}-${randomBytes(2).toString('hex')}`;
}

@Controller('api/projects')
@UseGuards(AuthGuard, RolesGuard)
export class ProjectsController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    const projects = await prisma.project.findMany({
      where: { organizationId: req.auth!.organizationId },
      include: {
        scans: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            assessmentType: true,
            postureScore: true,
            postureGrade: true,
            createdAt: true,
          },
        },
        _count: {
          select: {
            scans: true,
            securityIssues: { where: { status: { in: ['OPEN', 'IN_PROGRESS', 'FIXED_PENDING_VERIFICATION'] } } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return { projects };
  }

  @Post()
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async create(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(CreateProjectSchema)) body: z.infer<typeof CreateProjectSchema>,
  ) {
    const project = await prisma.project.create({
      data: {
        organizationId: req.auth!.organizationId,
        name: body.name.trim(),
        slug: makeProjectSlug(body.name),
        description: body.description?.trim() || null,
        repositoryUrl: body.repositoryUrl || null,
        defaultBranch: body.defaultBranch || 'main',
        liveUrl: body.liveUrl || null,
        retentionDays: body.retentionDays ?? 30,
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'PROJECT_CREATED',
      resourceType: 'Project',
      resourceId: project.id,
      metadata: { name: project.name },
    });

    return { project };
  }

  @Get(':id/security-history')
  async securityHistory(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const project = await prisma.project.findFirst({
      where: { id, organizationId: req.auth!.organizationId },
      select: { id: true, name: true, repositoryUrl: true, defaultBranch: true, detectedStack: true },
    });
    if (!project) throw new NotFoundException('Project not found');

    const [scans, issueStatusCounts] = await Promise.all([
      prisma.scan.findMany({
        where: { projectId: id, status: 'COMPLETED' },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          createdAt: true,
          completedAt: true,
          sourceType: true,
          assessmentType: true,
          branch: true,
          commitSha: true,
          postureScore: true,
          postureGrade: true,
          warnings: true,
          aiSummary: true,
          occurrences: {
            select: {
              severity: true,
              issue: {
                select: { id: true, fingerprint: true, title: true, severity: true, status: true, category: true },
              },
            },
          },
        },
      }),
      prisma.securityIssue.groupBy({
        by: ['status'],
        where: { projectId: id },
        _count: { _all: true },
      }),
    ]);

    const snapshotFor = (scan: (typeof scans)[number]): ScanIssueSnapshot[] =>
      scan.occurrences.map((o) => ({
        issueId: o.issue.id,
        fingerprint: o.issue.fingerprint,
        title: o.issue.title,
        severity: o.severity,
        status: o.issue.status,
        category: o.issue.category,
      }));

    const baseline = scans[0] ?? null;
    const baselineSnapshot = baseline ? snapshotFor(baseline) : [];
    let previousSnapshot = baselineSnapshot;

    const timeline = scans.map((scan, index) => {
      const snapshot = snapshotFor(scan);
      const diff = compareScanSnapshots(previousSnapshot, snapshot);
      const fromBaseline = compareScanSnapshots(baselineSnapshot, snapshot);
      const previous = index > 0 ? scans[index - 1]! : null;
      const aiSummary = scan.aiSummary as { verifiedFixedOnRescan?: number } | null;

      const entry = {
        id: scan.id,
        createdAt: scan.createdAt,
        completedAt: scan.completedAt,
        sourceType: scan.sourceType,
        assessmentType: scan.assessmentType,
        branch: scan.branch,
        commitSha: scan.commitSha,
        postureScore: scan.postureScore,
        postureGrade: scan.postureGrade,
        scoreDeltaFromPrevious:
          scan.postureScore !== null && previous?.postureScore !== null && previous?.postureScore !== undefined
            ? scan.postureScore - previous.postureScore
            : null,
        scoreDeltaFromBaseline:
          scan.postureScore !== null && baseline?.postureScore !== null && baseline?.postureScore !== undefined
            ? scan.postureScore - baseline.postureScore
            : null,
        findingsCount: snapshot.length,
        newIssues: diff.newIssues.length,
        resolvedIssues: diff.resolvedIssues.length,
        persistentIssues: diff.persistentIssues.length,
        newIssuesSinceBaseline: fromBaseline.newIssues.length,
        resolvedIssuesSinceBaseline: fromBaseline.resolvedIssues.length,
        verifiedFixedOnRescan: aiSummary?.verifiedFixedOnRescan ?? 0,
        warnings: scan.warnings ?? [],
      };
      previousSnapshot = snapshot;
      return entry;
    });

    const countByStatus = (status: string) =>
      issueStatusCounts.find((row) => row.status === status)?._count._all ?? 0;
    const openIssues =
      countByStatus('OPEN') + countByStatus('IN_PROGRESS') + countByStatus('FIXED_PENDING_VERIFICATION');
    const latest = timeline[timeline.length - 1] ?? null;

    return {
      project,
      summary: {
        completedScans: timeline.length,
        baselineScore: baseline?.postureScore ?? null,
        baselineGrade: baseline?.postureGrade ?? null,
        latestScore: latest?.postureScore ?? null,
        latestGrade: latest?.postureGrade ?? null,
        bestScore: timeline.reduce<number | null>(
          (best, entry) => (entry.postureScore === null ? best : Math.max(best ?? 0, entry.postureScore)),
          null,
        ),
        scoreChangeFromBaseline: latest?.scoreDeltaFromBaseline ?? null,
        verifiedFixedIssues: countByStatus('VERIFIED_FIXED'),
        pendingVerificationIssues: countByStatus('FIXED_PENDING_VERIFICATION'),
        activeIssues: openIssues,
        totalResolvedAcrossScans: timeline.reduce((sum, entry) => sum + entry.resolvedIssues, 0),
        needsRescan: countByStatus('FIXED_PENDING_VERIFICATION') > 0,
      },
      timeline: [...timeline].reverse(),
    };
  }

  @Get(':id')
  async getOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const project = await prisma.project.findFirst({
      where: { id, organizationId: req.auth!.organizationId },
      include: {
        targets: {
          include: {
            authorizations: { orderBy: { grantedAt: 'desc' }, take: 5 },
          },
        },
        scans: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            scannerExecutions: true,
          },
        },
        _count: {
          select: {
            securityIssues: true,
            scans: true,
          },
        },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    return { project };
  }

  @Patch(':id')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateProjectSchema)) body: z.infer<typeof UpdateProjectSchema>,
  ) {
    const existing = await prisma.project.findFirst({
      where: { id, organizationId: req.auth!.organizationId },
    });
    if (!existing) throw new NotFoundException('Project not found');

    const project = await prisma.project.update({
      where: { id },
      data: {
        ...(body.name ? { name: body.name.trim() } : {}),
        ...(body.description !== undefined ? { description: body.description || null } : {}),
        ...(body.repositoryUrl !== undefined ? { repositoryUrl: body.repositoryUrl || null } : {}),
        ...(body.defaultBranch ? { defaultBranch: body.defaultBranch } : {}),
        ...(body.liveUrl !== undefined ? { liveUrl: body.liveUrl || null } : {}),
        ...(body.retentionDays !== undefined ? { retentionDays: body.retentionDays } : {}),
      },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'PROJECT_UPDATED',
      resourceType: 'Project',
      resourceId: id,
    });

    return { project };
  }

  @Delete(':id')
  @RequireRoles('ADMIN', 'OWNER')
  async remove(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const existing = await prisma.project.findFirst({
      where: { id, organizationId: req.auth!.organizationId },
    });
    if (!existing) throw new NotFoundException('Project not found');

    await prisma.project.delete({ where: { id } });
    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'PROJECT_DELETED',
      resourceType: 'Project',
      resourceId: id,
    });

    return { ok: true };
  }

  @Get(':id/checklist')
  async getChecklist(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const project = await prisma.project.findFirst({
      where: { id, organizationId: req.auth!.organizationId },
    });
    if (!project) throw new NotFoundException('Project not found');

    const items = await prisma.checklistItem.findMany({
      where: { projectId: id },
      include: {
        issue: {
          select: { id: true, title: true, severity: true, status: true, filePath: true, url: true },
        },
      },
      orderBy: [{ completed: 'asc' }, { priorityRank: 'asc' }, { createdAt: 'desc' }],
    });
    return { items };
  }

  @Patch(':id/checklist/:itemId')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async toggleChecklistItem(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: { completed: boolean },
  ) {
    const project = await prisma.project.findFirst({
      where: { id, organizationId: req.auth!.organizationId },
    });
    if (!project) throw new NotFoundException('Project not found');

    const existing = await prisma.checklistItem.findFirst({
      where: { id: itemId, projectId: id },
    });
    if (!existing) throw new NotFoundException('Checklist item not found');

    const item = await prisma.checklistItem.update({
      where: { id: itemId },
      data: {
        completed: Boolean(body.completed),
        completedAt: body.completed ? new Date() : null,
      },
    });
    return { item };
  }
}

