import { generateRemediationGuidance, AiEngineConfig } from '@prooflayer/ai-engine';
import { Prisma, prisma } from '@prooflayer/database';
import { deduplicateNormalizedFindings, NormalizedFinding } from '@prooflayer/findings';
import { calculateSecurityPosture } from '@prooflayer/risk-engine';
import {
  runGitleaksAdapter,
  runLivePassiveInspector,
  runOsvScannerAdapter,
  runOwaspZapAdapter,
  runProoflayerStaticAdapter,
  runSemgrepAdapter,
  runTrivyAdapter,
  ScannerRunResult,
} from '@prooflayer/scanner-adapters';
import {
  cloneGitHubRepository,
  createIsolatedWorkspace,
  describeScanFailure,
  detectTechStack,
  encryptSensitiveString,
  extractZipSafely,
  getRepositoryMetadata,
  GitHubApiError,
  parseGitHubRepositoryUrl,
  resolveArchiveLimits,
  resolveInstallationAccessToken,
} from '@prooflayer/scanner-core';
import { AssessmentType, Confidence, FindingStatus, Severity } from '@prooflayer/shared';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deleteUploadArtifact, downloadArtifactBytes } from './artifact-loader.js';

export interface ScanJobPayload {
  scanId: string;
  projectId: string;
  organizationId: string;
  kind: 'source' | 'live';
  scanners?: string[];
  enableAiEnrichment: boolean;
  maxPages?: number;
}

function getAiConfig(): AiEngineConfig {
  return {
    provider: process.env.AI_PROVIDER,
    apiKey: process.env.AI_API_KEY,
    model: process.env.AI_MODEL,
    baseUrl: process.env.AI_BASE_URL,
    timeoutMs: Number(process.env.AI_TIMEOUT_MS ?? 25_000),
    maxTokens: Number(process.env.AI_MAX_TOKENS ?? 1400),
  };
}

const SEVERITY_RANK: Record<Severity, number> = {
  CRITICAL: 1,
  HIGH: 2,
  MEDIUM: 3,
  LOW: 4,
  INFO: 5,
};

export async function processScanJob(payload: ScanJobPayload): Promise<void> {
  const scan = await prisma.scan.findUnique({
    where: { id: payload.scanId },
    include: {
      project: true,
      target: {
        include: {
          authorizations: {
            where: { revokedAt: null, expiresAt: { gt: new Date() }, confirmedOwnership: true },
          },
        },
      },
    },
  });

  if (!scan || scan.status === 'CANCELLED') {
    return;
  }

  await prisma.scan.update({
    where: { id: scan.id },
    data: { status: 'PREPARING', startedAt: new Date() },
  });

  const workspace = await createIsolatedWorkspace(`pl-${scan.id}-`);
  const warnings: string[] = [];
  let currentStage: 'PREPARING' | 'SCANNING' | 'ANALYZING' = 'PREPARING';
  let scannerResults: ScannerRunResult[] = [];
  let detectedStack: unknown = scan.project.detectedStack ?? undefined;
  let commitSha = scan.commitSha;
  let branch = scan.branch;

  try {
    if (payload.kind === 'source') {
      if (scan.sourceType === 'GITHUB') {
        const repoUrl = scan.repositoryUrl || scan.project.repositoryUrl;
        if (!repoUrl) throw new Error('Missing repository URL on project');

        let accessToken: string | undefined;
        if (scan.installationId) {
          const installation = await prisma.gitHubInstallation.findFirst({
            where: {
              installationId: scan.installationId,
              organizationId: payload.organizationId,
              revokedAt: null,
              suspendedAt: null,
            },
          });
          if (!installation) {
            throw new Error('GitHub installation was revoked. Reconnect GitHub before scanning private repositories.');
          }
          accessToken = await resolveInstallationAccessToken(installation, {
            onInvalidated: async () => {
              await prisma.gitHubInstallation.updateMany({
                where: { id: installation.id },
                data: { revokedAt: new Date(), encryptedAccessToken: null, tokenExpiresAt: null },
              });
            },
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
        }

        if (accessToken) {
          const parsed = parseGitHubRepositoryUrl(repoUrl);
          if (!parsed) throw new Error('Invalid GitHub repository URL on scan');
          try {
            await getRepositoryMetadata(accessToken, parsed.owner, parsed.repo);
          } catch (err) {
            if (err instanceof GitHubApiError && (err.status === 403 || err.status === 404)) {
              throw new Error(
                `Connected GitHub installation cannot access ${parsed.owner}/${parsed.repo}. It may be excluded from selected repositories or the installation was revoked.`,
              );
            }
            throw err;
          }
        }

        const clone = await cloneGitHubRepository({
          repositoryUrl: repoUrl,
          branch: scan.branch ?? scan.project.defaultBranch,
          destDir: workspace.sourceDir,
          accessToken,
        });
        commitSha = clone.commitSha;
        branch = clone.branch;
        const parsedClone = parseGitHubRepositoryUrl(repoUrl);
        if (parsedClone && (!scan.repositoryOwner || !scan.repositoryName)) {
          await prisma.scan.update({
            where: { id: scan.id },
            data: { repositoryOwner: parsedClone.owner, repositoryName: parsedClone.repo },
          });
        }
      } else if (scan.sourceType === 'ZIP_UPLOAD' || scan.sourceType === 'CLI') {
        if (!scan.artifactKey) throw new Error('Missing artifactKey for uploaded archive');
        const bytes = await downloadArtifactBytes(scan.artifactKey);
        const zipPath = join(workspace.rootDir, 'input.zip');
        await writeFile(zipPath, bytes, { mode: 0o600 });
        const extractStats = await extractZipSafely(zipPath, workspace.sourceDir, resolveArchiveLimits());
        if ((extractStats.unwrappedRoots ?? []).length > 0) {
          warnings.push(`Normalised nested archive root folder: ${extractStats.unwrappedRoots!.join(' / ')}.`);
        }
        if (extractStats.skippedEntries.length > 0) {
          warnings.push(`Skipped ${extractStats.skippedEntries.length} vendor/git entries during extraction.`);
        }
      }

      detectedStack = await detectTechStack(workspace.sourceDir);
      await prisma.project.update({
        where: { id: scan.projectId },
        data: { detectedStack: detectedStack as Prisma.InputJsonValue },
      });

      currentStage = 'SCANNING';
      await prisma.scan.update({
        where: { id: scan.id },
        data: {
          status: 'SCANNING',
          commitSha,
          branch,
          detectedStack: detectedStack as Prisma.InputJsonValue,
        },
      });

      const requested = new Set(
        payload.scanners && payload.scanners.length > 0
          ? payload.scanners
          : ['prooflayer-static', 'semgrep', 'gitleaks', 'osv-scanner', 'trivy'],
      );

      // Respect the configured worker timeout for every scanner instead of letting
      // individual adapters fall back to their shorter hardcoded defaults.
      const configuredTimeoutMs = Number(process.env.SCANNER_TIMEOUT_MS ?? 300_000);
      const scannerTimeoutMs = Number.isFinite(configuredTimeoutMs)
        ? Math.min(600_000, Math.max(30_000, configuredTimeoutMs))
        : 300_000;
      const scannerCtx = { sourceDir: workspace.sourceDir, timeoutMs: scannerTimeoutMs };
      const runnerMap: Record<string, () => Promise<ScannerRunResult>> = {
        'prooflayer-static': () => runProoflayerStaticAdapter(scannerCtx),
        semgrep: () => runSemgrepAdapter(scannerCtx),
        gitleaks: () => runGitleaksAdapter(scannerCtx),
        'osv-scanner': () => runOsvScannerAdapter(scannerCtx),
        trivy: () => runTrivyAdapter(scannerCtx),
      };

      const selectedNames = Array.from(requested).filter((name) => runnerMap[name]);
      const tasks = selectedNames.map(async (name) => {
        try {
          const result = await runnerMap[name]!();
          await prisma.scannerExecution.create({
            data: {
              scanId: scan.id,
              scannerName: result.scannerName,
              scannerVersion: result.scannerVersion,
              status: result.status,
              findingsCount: result.findings.length,
              durationMs: result.durationMs,
              diagnostic: result.diagnostic ?? null,
            },
          });
          return result;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Scanner execution failed unexpectedly.';
          const failed: ScannerRunResult = {
            scannerName: name,
            scannerVersion: null,
            status: 'FAILED',
            durationMs: 0,
            diagnostic: message,
            findings: [],
          };
          await prisma.scannerExecution.create({
            data: {
              scanId: scan.id,
              scannerName: name,
              status: 'FAILED',
              findingsCount: 0,
              durationMs: 0,
              diagnostic: message.slice(0, 500),
            },
          });
          return failed;
        }
      });

      scannerResults = await Promise.all(tasks);
    } else {
      // Live Assessment Pipeline
      if (!scan.target) throw new Error('Live target record not found');

      if (
        (scan.assessmentType === 'LIVE_CONTROLLED_DAST' || scan.assessmentType === 'LIVE_AUTHENTICATED') &&
        (scan.target.verificationStatus !== 'VERIFIED' ||
          !scan.target.authorizations.some((a) => a.assessmentLevel === scan.assessmentType))
      ) {
        throw new Error('Live assessment blocked: ownership verification and active authorization required');
      }

      currentStage = 'SCANNING';
      await prisma.scan.update({
        where: { id: scan.id },
        data: { status: 'SCANNING' },
      });

      const liveCtx = {
        targetUrl: scan.target.url,
        assessmentType: scan.assessmentType as AssessmentType,
        allowedPaths: scan.target.allowedPaths,
        excludedPaths: scan.target.excludedPaths,
        maxPages: payload.maxPages ?? Number(process.env.LIVE_SCAN_MAX_PAGES ?? 25),
        requestsPerSecond: scan.target.requestsPerSecond,
        timeoutMs: Number(process.env.LIVE_SCAN_TIMEOUT_MS ?? 25_000),
        zapApiUrl: process.env.ZAP_API_URL,
        zapApiKey: process.env.ZAP_API_KEY,
      };

      const liveRunners: Array<{ name: string; run: () => Promise<ScannerRunResult> }> = [
        { name: 'live-passive', run: () => runLivePassiveInspector(liveCtx) },
        { name: 'owasp-zap', run: () => runOwaspZapAdapter(liveCtx) },
      ];
      scannerResults = await Promise.all(
        liveRunners.map(async ({ name, run }) => {
          try {
            const result = await run();
            await prisma.scannerExecution.create({
              data: {
                scanId: scan.id,
                scannerName: result.scannerName,
                scannerVersion: result.scannerVersion,
                status: result.status,
                findingsCount: result.findings.length,
                durationMs: result.durationMs,
                diagnostic: result.diagnostic ?? null,
              },
            });
            return result;
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Live scanner execution failed unexpectedly.';
            await prisma.scannerExecution.create({
              data: { scanId: scan.id, scannerName: name, status: 'FAILED', findingsCount: 0, durationMs: 0, diagnostic: message.slice(0, 500) },
            });
            return { scannerName: name, scannerVersion: null, status: 'FAILED', durationMs: 0, diagnostic: message, findings: [] } as ScannerRunResult;
          }
        }),
      );

      const passiveResult = scannerResults.find((r) => r.scannerName === 'live-passive');
      await prisma.scanAssessment.create({
        data: {
          scanId: scan.id,
          assessmentType: scan.assessmentType,
          scopeDescription: `Target ${scan.target.url} (rate limit ${scan.target.requestsPerSecond} req/s)`,
          pagesDiscovered: passiveResult?.metadata?.pagesDiscovered ?? 0,
          endpointsTested: passiveResult?.metadata?.endpointsTested ?? 0,
          limitations:
            'External live assessment inspects observable HTTP/TLS responses and public endpoints. It cannot inspect internal source code or prove inaccessible backend authorization logic is secure.',
        },
      });
    }

    // Scanner executions are persisted as each scanner completes (above) so the UI can show live progress.
    // Surface every degraded scanner (not just UNAVAILABLE) so a completed scan never
    // pretends to have full coverage when a scanner timed out or failed.
    const degradedScanners: ScannerRunResult[] = [];
    for (const res of scannerResults) {
      if (res.status === 'UNAVAILABLE' || res.status === 'TIMED_OUT' || res.status === 'FAILED') {
        degradedScanners.push(res);
        warnings.push(`${res.scannerName} (${res.status.toLowerCase()}): ${res.diagnostic ?? 'No diagnostic available.'}`);
      } else if (res.status === 'COMPLETED' && res.diagnostic) {
        // A COMPLETED scanner with a diagnostic used a degraded path (e.g. offline fallback rules).
        degradedScanners.push(res);
        warnings.push(`${res.scannerName} (limited coverage): ${res.diagnostic}`);
      }
    }

    // Normalize & deduplicate findings across scanners
    const rawCombined: NormalizedFinding[] = scannerResults.flatMap((r) => r.findings);
    const normalized = deduplicateNormalizedFindings(rawCombined);

    currentStage = 'ANALYZING';
    await prisma.scan.update({
      where: { id: scan.id },
      data: { status: 'ANALYZING' },
    });

    const seenFingerprints = new Set<string>();
    const aiConfig = getAiConfig();
    let aiEnrichedCount = 0;

    for (const item of normalized) {
      seenFingerprints.add(item.fingerprint);

      const issue = await prisma.securityIssue.upsert({
        where: {
          projectId_fingerprint: {
            projectId: scan.projectId,
            fingerprint: item.fingerprint,
          },
        },
        update: {
          lastDetectedAt: new Date(),
          severity: item.severity,
          confidence: item.confidence,
          lineStart: item.lineStart ?? null,
          lineEnd: item.lineEnd ?? null,
          // If an issue was marked FIXED_PENDING_VERIFICATION and came back, reopen it!
          ...(await (async () => {
            const cur = await prisma.securityIssue.findUnique({
              where: { projectId_fingerprint: { projectId: scan.projectId, fingerprint: item.fingerprint } },
              select: { status: true },
            });
            return cur?.status === 'FIXED_PENDING_VERIFICATION' || cur?.status === 'VERIFIED_FIXED'
              ? { status: 'OPEN' as const }
              : {};
          })()),
        },
        create: {
          projectId: scan.projectId,
          fingerprint: item.fingerprint,
          title: item.title,
          description: item.description,
          severity: item.severity,
          confidence: item.confidence,
          classification: item.classification,
          category: item.category,
          scannerSource: item.scannerSource,
          ruleId: item.ruleId,
          cweId: item.cweId ?? null,
          owaspCategory: item.owaspCategory ?? null,
          filePath: item.filePath ?? null,
          lineStart: item.lineStart ?? null,
          lineEnd: item.lineEnd ?? null,
          url: item.url ?? null,
          endpoint: item.endpoint ?? null,
          httpMethod: item.httpMethod ?? null,
          status: 'OPEN',
        },
      });

      const occurrence = await prisma.findingOccurrence.create({
        data: {
          scanId: scan.id,
          issueId: issue.id,
          severity: item.severity,
          confidence: item.confidence,
          filePath: item.filePath ?? null,
          lineStart: item.lineStart ?? null,
          lineEnd: item.lineEnd ?? null,
          url: item.url ?? null,
          endpoint: item.endpoint ?? null,
        },
      });

      await prisma.findingEvidence.create({
        data: {
          occurrenceId: occurrence.id,
          scannerSource: item.scannerSource,
          scannerVersion: item.scannerVersion,
          evidenceText: item.evidenceRedacted,
          codeSnippet: item.codeSnippetRedacted ?? null,
          technicalImpact: item.technicalImpact,
        },
      });

      // Generate AI remediation (or deterministic grounded fallback) if missing
      const existingAi = await prisma.aiRemediation.findUnique({ where: { issueId: issue.id } });
      if (!existingAi && payload.enableAiEnrichment && aiEnrichedCount < 20) {
        aiEnrichedCount += 1;
        const guidance = await generateRemediationGuidance(item, aiConfig, detectedStack);
        await prisma.aiRemediation.create({
          data: {
            issueId: issue.id,
            provider: guidance.provider,
            model: guidance.model,
            isDeterministicFallback: guidance.isDeterministicFallback,
            summary: guidance.output.summary,
            plainEnglish: guidance.output.plainEnglish,
            technicalExplanation: guidance.output.technicalExplanation,
            businessImpact: guidance.output.businessImpact,
            recommendedSeverity: guidance.output.recommendedSeverity,
            confidenceNote: guidance.output.confidenceNote,
            remediationSteps: guidance.output.remediationSteps as Prisma.InputJsonValue,
            codeExample: guidance.output.codeExample ?? null,
            verificationSteps: guidance.output.verificationSteps as Prisma.InputJsonValue,
            references: guidance.output.references as Prisma.InputJsonValue,
            promptTokens: guidance.promptTokens,
            completionTokens: guidance.completionTokens,
            estimatedCostUsd: guidance.estimatedCostUsd,
          },
        });
      }

      // Ensure remediation checklist task exists for open issue
      const existingTask = await prisma.checklistItem.findFirst({
        where: { projectId: scan.projectId, issueId: issue.id },
      });
      if (!existingTask) {
        await prisma.checklistItem.create({
          data: {
            projectId: scan.projectId,
            issueId: issue.id,
            title: `Remediate: ${item.title}`,
            description: item.defaultRemediation,
            priorityRank: SEVERITY_RANK[item.severity] * 10,
          },
        });
      }
    }

    // Verify fixes: issues previously marked FIXED_PENDING_VERIFICATION in matching scope that did not recur
    const isSource = payload.kind === 'source';
    const pendingVerification = await prisma.securityIssue.findMany({
      where: {
        projectId: scan.projectId,
        status: 'FIXED_PENDING_VERIFICATION',
        category: isSource
          ? { in: ['AUTH_AUTHZ', 'API_SECURITY', 'DATABASE_SECURITY', 'SECRETS_ENV', 'DEPENDENCIES', 'INFRA_CONFIG', 'FRONTEND_SECURITY'] }
          : { in: ['LIVE_TLS_TRANSPORT', 'LIVE_HEADERS_COOKIES', 'LIVE_EXPOSURE', 'LIVE_DAST'] },
      },
    });

    let verifiedFixedCount = 0;
    for (const pending of pendingVerification) {
      if (!seenFingerprints.has(pending.fingerprint)) {
        await prisma.securityIssue.update({
          where: { id: pending.id },
          data: { status: 'VERIFIED_FIXED' },
        });
        verifiedFixedCount += 1;
      }
    }

    // Compute explainable security posture score across project's issues
    const allProjectIssues = await prisma.securityIssue.findMany({
      where: { projectId: scan.projectId },
      select: { severity: true, confidence: true, status: true },
    });

    const posture = calculateSecurityPosture(
      allProjectIssues.map((i) => ({
        severity: i.severity as Severity,
        confidence: i.confidence as Confidence,
        status: i.status as FindingStatus,
      })),
      scan.assessmentType as AssessmentType,
    );

    const criticalOrHighCount = normalized.filter(
      (f) => f.severity === 'CRITICAL' || f.severity === 'HIGH',
    ).length;

    const degradedNote =
      degradedScanners.length > 0
        ? ` Partial coverage: ${degradedScanners.map((r) => `${r.scannerName} ${r.status === 'COMPLETED' ? 'limited coverage' : r.status.toLowerCase()}`).join(', ')}. Findings from those scanners are ${degradedScanners.some((r) => r.status !== 'COMPLETED') ? 'excluded; ' : ''}retry the scan for full coverage.`
        : '';
    const coverageDisclosure = `${posture.coverageDisclosure}${degradedNote}`;

    await prisma.scan.update({
      where: { id: scan.id },
      data: {
        status: 'COMPLETED',
        postureScore: posture.score,
        postureGrade: posture.grade,
        postureBreakdown: posture as unknown as Prisma.InputJsonValue,
        coverageDisclosure,
        warnings,
        completedAt: new Date(),
        aiSummary: {
          aiConfigured: Boolean(aiConfig.provider && aiConfig.apiKey),
          enrichedIssues: aiEnrichedCount,
          verifiedFixedOnRescan: verifiedFixedCount,
        } as Prisma.InputJsonValue,
      },
    });

    await prisma.notification.create({
      data: {
        organizationId: payload.organizationId,
        title: `Scan completed: ${scan.project.name}`,
        message: `${normalized.length} findings (${criticalOrHighCount} Critical/High). Posture score: ${posture.score}/100 (Grade ${posture.grade}).${degradedNote}`,
        severity: criticalOrHighCount > 0 ? 'warning' : 'info',
      },
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    await prisma.scan.update({
      where: { id: scan.id },
      data: {
        status: 'FAILED',
        failedStage: currentStage,
        errorMessage,
        warnings,
        completedAt: new Date(),
      },
    });
    await prisma.notification.create({
      data: {
        organizationId: payload.organizationId,
        title: `Scan failed: ${scan.project.name}`,
        message: `${describeScanFailure(errorMessage, currentStage).headline}. ${errorMessage.slice(0, 240)}`,
        severity: 'error',
      },
    }).catch(() => undefined);

    // Record explicit telemetry for expected scanners that never started/finished so the
    // UI never misrepresents them as still running after the scan has stopped.
    const expectedNames =
      payload.kind === 'live'
        ? ['live-passive', 'owasp-zap']
        : payload.scanners && payload.scanners.length > 0
          ? payload.scanners
          : ['prooflayer-static', 'semgrep', 'gitleaks', 'osv-scanner', 'trivy'];
    const existing = await prisma.scannerExecution.findMany({
      where: { scanId: scan.id },
      select: { scannerName: true },
    });
    const recorded = new Set(existing.map((e) => e.scannerName));
    for (const name of expectedNames) {
      if (recorded.has(name)) continue;
      await prisma.scannerExecution.create({
        data: {
          scanId: scan.id,
          scannerName: name,
          status: 'SKIPPED',
          findingsCount: 0,
          durationMs: 0,
          diagnostic: `Scan stopped during ${currentStage.toLowerCase()} before this scanner completed. Retry the scan to run it again.`,
        },
      }).catch(() => undefined);
    }
  } finally {
    await workspace.cleanup();
    if (scan.artifactKey) {
      // Uploaded source archives are ephemeral: remove them from object storage once
      // the scan is finished so no raw customer code lingers unnecessarily.
      try {
        await deleteUploadArtifact(scan.artifactKey);
        await prisma.scan.update({
          where: { id: scan.id },
          data: { artifactDeletedAt: new Date() },
        });
      } catch (cleanupErr) {
        warnings.push(`Could not delete uploaded archive: ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`);
        await prisma.scan.update({
          where: { id: scan.id },
          data: { warnings },
        }).catch(() => undefined);
      }
    }
  }
}

