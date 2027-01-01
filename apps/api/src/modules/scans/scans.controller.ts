import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { prisma } from '@prooflayer/database';
import { compareScanSnapshots } from '@prooflayer/findings';
import {
  getRepositoryMetadata,
  listRepositoryBranchesAllPages,
  parseGitHubRepositoryUrl,
  parseUploadArtifactKey,
  describeScanFailure,
} from '@prooflayer/scanner-core';
import { TriggerLiveScanSchema, TriggerSourceScanSchema } from '@prooflayer/shared';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service.js';
import { AuthenticatedRequest, AuthGuard, RequireRoles, RolesGuard } from '../../common/auth.guard.js';
import { GitHubInstallationService } from '../../common/github-installation.service.js';
import { QueueService } from '../../common/queue.service.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';

@Controller('api/scans')
@UseGuards(AuthGuard, RolesGuard)
export class ScansController {
  constructor(
    private readonly queue: QueueService,
    private readonly audit: AuditService,
    private readonly installations: GitHubInstallationService,
  ) {}

  @Post('source')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async triggerSourceScan(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(TriggerSourceScanSchema)) body: z.infer<typeof TriggerSourceScanSchema>,
  ) {
    const project = await prisma.project.findFirst({
      where: { id: body.projectId, organizationId: req.auth!.organizationId },
    });
    if (!project) throw new NotFoundException('Project not found');

    let repoUrl: string | undefined;
    let branch = body.branch || project.defaultBranch;
    let installationId: string | undefined;
    let parsedOwner: string | undefined;
    let parsedRepo: string | undefined;

    if (body.sourceType === 'GITHUB') {
      repoUrl = body.repositoryUrl || project.repositoryUrl || undefined;
      if (!repoUrl || !repoUrl.startsWith('https://github.com/')) {
        throw new BadRequestException('A valid https://github.com/ repository URL is required');
      }
      const parsed = parseGitHubRepositoryUrl(repoUrl);
      if (!parsed) throw new BadRequestException('A valid https://github.com/ repository URL is required');
      parsedOwner = parsed.owner;
      parsedRepo = parsed.repo;

      let expectedCommitSha: string | undefined;
      let accessToken: string | undefined;
      if (body.installationId) {
        // Connected flow: confirm installation belongs to this org AND can access the
        // exact repository/branch before scheduling. Never mint a token for arbitrary repos.
        installationId = body.installationId;
        accessToken = await this.installations.resolveAccessToken(
          installationId,
          req.auth!.organizationId,
        );
      } else {
        // Manual URL entry with active installations: resolve the installation that
        // actually owns/accesses this repository (personal or organization).
        try {
          const resolved = await this.installations.resolveAccessTokenForRepository(
            req.auth!.organizationId,
            parsed.owner,
            parsed.repo,
          );
          installationId = resolved.installation.installationId;
          accessToken = resolved.accessToken;
        } catch (err) {
          // No connected installation covers this URL; fall back to manual public cloning.
          if (!(err instanceof ForbiddenException)) return this.installations.translateApiError(err);
        }
      }

      if (installationId && accessToken) {
        try {
          const [metadata, branchResult] = await Promise.all([
            getRepositoryMetadata(accessToken, parsed.owner, parsed.repo),
            listRepositoryBranchesAllPages(accessToken, parsed.owner, parsed.repo),
          ]);
          const matchingBranch = branchResult.branches.find((b) => b.name === branch);
          if (!matchingBranch) {
            throw new BadRequestException(`Branch "${branch}" was not found in the selected repository.`);
          }
          branch = matchingBranch.name;
          expectedCommitSha = matchingBranch.commit.sha;
          // Keep the canonical HTTPS URL confirmed by the installation.
          repoUrl = `https://github.com/${metadata.full_name}`;
        } catch (err) {
          if (err instanceof BadRequestException) throw err;
          return this.installations.translateApiError(err);
        }
      }
      if (!expectedCommitSha) expectedCommitSha = body.commitSha;
      body.commitSha = expectedCommitSha;
    }

    if (body.sourceType === 'ZIP_UPLOAD' || body.sourceType === 'CLI') {
      if (!body.artifactKey) {
        throw new BadRequestException('An uploaded archive artifactKey is required');
      }
      const parsedKey = parseUploadArtifactKey(body.artifactKey);
      if (!parsedKey || parsedKey.organizationId !== req.auth!.organizationId) {
        throw new BadRequestException('Invalid archive artifact for this organization');
      }
    }

    const scan = await prisma.scan.create({
      data: {
        projectId: project.id,
        triggeredByUserId: req.auth!.userId,
        sourceType: body.sourceType,
        assessmentType: 'SOURCE_CODE',
        status: 'QUEUED',
        branch,
        commitSha: body.commitSha || null,
        repositoryUrl: repoUrl ?? null,
        repositoryOwner: parsedOwner ?? null,
        repositoryName: parsedRepo ?? null,
        installationId: installationId ?? null,
        artifactKey: body.artifactKey || null,
      },
    });

    const q = await this.queue.enqueueScan({
      scanId: scan.id,
      projectId: project.id,
      organizationId: req.auth!.organizationId,
      kind: 'source',
      scanners: body.scanners,
      enableAiEnrichment: body.enableAiEnrichment,
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'SOURCE_SCAN_TRIGGERED',
      resourceType: 'Scan',
      resourceId: scan.id,
      metadata: { sourceType: body.sourceType, queued: q.queued, installationId: installationId ?? null },
    });

    return { scan, queued: q.queued, jobId: q.jobId };
  }

  @Post('live')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async triggerLiveScan(
    @Req() req: AuthenticatedRequest,
    @Body(new ZodValidationPipe(TriggerLiveScanSchema)) body: z.infer<typeof TriggerLiveScanSchema>,
  ) {
    const project = await prisma.project.findFirst({
      where: { id: body.projectId, organizationId: req.auth!.organizationId },
    });
    if (!project) throw new NotFoundException('Project not found');

    const target = await prisma.projectTarget.findFirst({
      where: { id: body.targetId, projectId: project.id },
      include: {
        authorizations: {
          where: {
            revokedAt: null,
            expiresAt: { gt: new Date() },
            confirmedOwnership: true,
          },
          orderBy: { grantedAt: 'desc' },
        },
      },
    });

    if (!target) throw new NotFoundException('Live target not found');

    if (body.assessmentType === 'LIVE_CONTROLLED_DAST' || body.assessmentType === 'LIVE_AUTHENTICATED') {
      if (target.verificationStatus !== 'VERIFIED') {
        throw new ForbiddenException('Domain ownership verification is required prior to controlled active testing');
      }
      const matchingAuth = target.authorizations.find((a) => a.assessmentLevel === body.assessmentType);
      if (!matchingAuth) {
        throw new ForbiddenException(
          `An active, non-expired authorization record for ${body.assessmentType} is required`,
        );
      }
    }

    const scan = await prisma.scan.create({
      data: {
        projectId: project.id,
        targetId: target.id,
        triggeredByUserId: req.auth!.userId,
        sourceType: 'LIVE_URL',
        assessmentType: body.assessmentType,
        status: 'QUEUED',
      },
    });

    const q = await this.queue.enqueueScan({
      scanId: scan.id,
      projectId: project.id,
      organizationId: req.auth!.organizationId,
      kind: 'live',
      enableAiEnrichment: body.enableAiEnrichment,
      maxPages: body.maxPages,
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'LIVE_SCAN_TRIGGERED',
      resourceType: 'Scan',
      resourceId: scan.id,
      metadata: { targetUrl: target.url, assessmentType: body.assessmentType, queued: q.queued },
    });

    return { scan, queued: q.queued, jobId: q.jobId };
  }

  @Get()
  async list(@Req() req: AuthenticatedRequest, @Query('projectId') projectId?: string) {
    const scans = await prisma.scan.findMany({
      where: {
        project: { organizationId: req.auth!.organizationId },
        ...(projectId ? { projectId } : {}),
      },
      include: {
        project: { select: { id: true, name: true, repositoryUrl: true } },
        target: { select: { id: true, url: true, label: true, verificationStatus: true } },
        scannerExecutions: true,
        _count: { select: { occurrences: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return { scans };
  }

  @Get(':id')
  async getOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const scan = await prisma.scan.findFirst({
      where: { id, project: { organizationId: req.auth!.organizationId } },
      include: {
        project: { select: { id: true, name: true, repositoryUrl: true, liveUrl: true, detectedStack: true } },
        target: true,
        assessments: true,
        scannerExecutions: { orderBy: { executedAt: 'asc' } },
        occurrences: {
          include: {
            issue: {
              include: { aiRemediation: true },
            },
            evidence: true,
          },
        },
      },
    });
    if (!scan) throw new NotFoundException('Scan not found');
    return {
      scan,
      failure:
        scan.status === 'FAILED' || scan.status === 'CANCELLED'
          ? describeScanFailure(scan.errorMessage, scan.failedStage)
          : null,
    };
  }

  @Post(':id/retry')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async retry(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const scan = await prisma.scan.findFirst({
      where: { id, project: { organizationId: req.auth!.organizationId } },
      include: { scannerExecutions: { select: { status: true, diagnostic: true } } },
    });
    if (!scan) throw new NotFoundException('Scan not found');
    const hasDegradedCoverage = scan.scannerExecutions.some(
      (ex) =>
        ex.status === 'TIMED_OUT' ||
        ex.status === 'FAILED' ||
        ex.status === 'UNAVAILABLE' ||
        (ex.status === 'COMPLETED' && Boolean(ex.diagnostic)),
    );
    if (scan.status !== 'FAILED' && scan.status !== 'CANCELLED' && !(scan.status === 'COMPLETED' && hasDegradedCoverage)) {
      throw new BadRequestException('Only failed, cancelled, or partially covered scans can be retried');
    }

    if (scan.sourceType === 'ZIP_UPLOAD' || scan.sourceType === 'CLI') {
      throw new BadRequestException(
        'Uploaded source archives are deleted after each scan. Please upload the ZIP again to start a new scan.',
      );
    }

    if (scan.sourceType === 'GITHUB') {
      return this.triggerSourceScan(req, {
        projectId: scan.projectId,
        sourceType: 'GITHUB',
        repositoryUrl: scan.repositoryUrl ?? undefined,
        branch: scan.branch ?? undefined,
        installationId: scan.installationId ?? undefined,
        enableAiEnrichment: true,
      });
    }

    if (!scan.targetId) {
      throw new BadRequestException('The original live target is no longer available');
    }
    return this.triggerLiveScan(req, {
      projectId: scan.projectId,
      targetId: scan.targetId,
      assessmentType: scan.assessmentType as 'LIVE_PASSIVE' | 'LIVE_CONTROLLED_DAST' | 'LIVE_AUTHENTICATED',
      enableAiEnrichment: true,
      maxPages: 25,
    });
  }

  @Post(':id/cancel')
  @RequireRoles('MEMBER', 'ADMIN', 'OWNER')
  async cancel(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const scan = await prisma.scan.findFirst({
      where: { id, project: { organizationId: req.auth!.organizationId } },
    });
    if (!scan) throw new NotFoundException('Scan not found');

    if (scan.status === 'COMPLETED' || scan.status === 'FAILED' || scan.status === 'CANCELLED') {
      return { scan };
    }

    const updated = await prisma.scan.update({
      where: { id },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });

    await this.audit.log({
      organizationId: req.auth!.organizationId,
      userId: req.auth!.userId,
      action: 'SCAN_CANCELLED',
      resourceType: 'Scan',
      resourceId: id,
    });

    return { scan: updated };
  }

  @Get(':id/compare')
  async compare(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('baselineId') baselineId: string,
  ) {
    if (!baselineId) {
      throw new BadRequestException('baselineId query parameter is required');
    }

    const [currentScan, baselineScan] = await Promise.all([
      prisma.scan.findFirst({
        where: { id, project: { organizationId: req.auth!.organizationId } },
        include: { occurrences: { include: { issue: true } } },
      }),
      prisma.scan.findFirst({
        where: { id: baselineId, project: { organizationId: req.auth!.organizationId } },
        include: { occurrences: { include: { issue: true } } },
      }),
    ]);

    if (!currentScan || !baselineScan) {
      throw new NotFoundException('One or both scans were not found');
    }

    const toSnapshot = (scan: NonNullable<typeof currentScan>) =>
      scan.occurrences.map((o) => ({
        issueId: o.issue.id,
        fingerprint: o.issue.fingerprint,
        title: o.issue.title,
        severity: o.severity,
        status: o.issue.status,
        category: o.issue.category,
      }));

    const diff = compareScanSnapshots(toSnapshot(baselineScan), toSnapshot(currentScan));

    return {
      baseline: {
        id: baselineScan.id,
        createdAt: baselineScan.createdAt,
        postureScore: baselineScan.postureScore,
        postureGrade: baselineScan.postureGrade,
      },
      current: {
        id: currentScan.id,
        createdAt: currentScan.createdAt,
        postureScore: currentScan.postureScore,
        postureGrade: currentScan.postureGrade,
      },
      scoreDelta:
        currentScan.postureScore !== null && baselineScan.postureScore !== null
          ? currentScan.postureScore - baselineScan.postureScore
          : null,
      diff,
    };
  }

  @Get(':id/report.json')
  async exportJson(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const scan = await prisma.scan.findFirst({
      where: { id, project: { organizationId: req.auth!.organizationId } },
      include: {
        project: true,
        target: true,
        assessments: true,
        scannerExecutions: true,
        occurrences: {
          include: {
            issue: { include: { aiRemediation: true } },
            evidence: true,
          },
        },
      },
    });
    if (!scan) throw new NotFoundException('Scan not found');

    const payload = {
      generatedBy: 'Prooflayer Security Platform',
      tagline: "Know what's vulnerable. Know how to fix it.",
      exportedAt: new Date().toISOString(),
      project: {
        id: scan.project.id,
        name: scan.project.name,
        repositoryUrl: scan.project.repositoryUrl,
      },
      scan: {
        id: scan.id,
        sourceType: scan.sourceType,
        assessmentType: scan.assessmentType,
        status: scan.status,
        branch: scan.branch,
        commitSha: scan.commitSha,
        postureScore: scan.postureScore,
        postureGrade: scan.postureGrade,
        postureBreakdown: scan.postureBreakdown,
        coverageDisclosure: scan.coverageDisclosure,
        startedAt: scan.startedAt,
        completedAt: scan.completedAt,
      },
      scannerExecutions: scan.scannerExecutions,
      findings: scan.occurrences.map((o) => ({
        issueId: o.issue.id,
        fingerprint: o.issue.fingerprint,
        title: o.issue.title,
        severity: o.severity,
        confidence: o.confidence,
        status: o.issue.status,
        category: o.issue.category,
        scannerSource: o.issue.scannerSource,
        ruleId: o.issue.ruleId,
        cweId: o.issue.cweId,
        location: o.filePath ? `${o.filePath}:${o.lineStart ?? 1}` : o.url,
        evidence: o.evidence.map((e) => ({
          evidenceText: e.evidenceText,
          codeSnippet: e.codeSnippet,
          technicalImpact: e.technicalImpact,
        })),
        remediation: o.issue.aiRemediation,
      })),
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="prooflayer-report-${scan.id}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  }

  @Get(':id/report.pdf')
  async exportPdf(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const scan = await prisma.scan.findFirst({
      where: { id, project: { organizationId: req.auth!.organizationId } },
      include: {
        project: true,
        scannerExecutions: true,
        occurrences: {
          include: {
            issue: { include: { aiRemediation: true } },
            evidence: true,
          },
        },
      },
    });
    if (!scan) throw new NotFoundException('Scan not found');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="prooflayer-report-${scan.id}.pdf"`);

    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    doc.pipe(res);

    doc.fontSize(18).fillColor('#101418').text('PROOFLAYER SECURITY REPORT');
    doc.fontSize(10).fillColor('#545E65').text("Know what's vulnerable. Know how to fix it.");
    doc.moveDown();

    doc.fontSize(12).fillColor('#101418').text(`Project: ${scan.project.name}`);
    doc.fontSize(10).fillColor('#545E65').text(`Scan ID: ${scan.id}`);
    doc.text(`Assessment Type: ${scan.assessmentType} | Source: ${scan.sourceType}`);
    doc.text(`Status: ${scan.status} | Branch: ${scan.branch ?? 'N/A'} | Commit: ${scan.commitSha ?? 'N/A'}`);
    doc.text(`Security Posture Score: ${scan.postureScore ?? 'N/A'} / 100 (Grade ${scan.postureGrade ?? 'N/A'})`);
    if (scan.coverageDisclosure) {
      doc.moveDown(0.5);
      doc.fontSize(9).fillColor('#545E65').text(`Coverage Disclosure: ${scan.coverageDisclosure}`);
    }

    doc.moveDown();
    doc.fontSize(12).fillColor('#101418').text('Scanner Executions');
    for (const exec of scan.scannerExecutions) {
      doc
        .fontSize(9)
        .fillColor('#222A30')
        .text(
          `- ${exec.scannerName} (${exec.scannerVersion ?? 'N/A'}): ${exec.status} | ${exec.findingsCount} findings (${exec.durationMs}ms)${exec.diagnostic ? ` — ${exec.diagnostic}` : ''}`,
        );
    }

    doc.moveDown();
    doc.fontSize(12).fillColor('#101418').text(`Findings (${scan.occurrences.length})`);
    doc.moveDown(0.5);

    for (const occ of scan.occurrences.slice(0, 60)) {
      doc
        .fontSize(10)
        .fillColor('#101418')
        .text(`[${occ.severity}] ${occ.issue.title} (${occ.issue.status})`);
      doc
        .fontSize(9)
        .fillColor('#545E65')
        .text(
          `Location: ${occ.filePath ? `${occ.filePath}:${occ.lineStart ?? 1}` : occ.url ?? 'N/A'} | Scanner: ${occ.issue.scannerSource} | Rule: ${occ.issue.ruleId}`,
        );
      if (occ.evidence[0]) {
        doc.fontSize(9).fillColor('#222A30').text(`Evidence: ${occ.evidence[0].evidenceText}`);
      }
      if (occ.issue.aiRemediation) {
        doc.fontSize(9).fillColor('#496835').text(`Remediation: ${occ.issue.aiRemediation.plainEnglish}`);
      }
      doc.moveDown(0.6);
    }

    doc.end();
  }
}

