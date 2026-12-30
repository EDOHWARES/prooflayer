import { normalizeFinding } from '@prooflayer/findings';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  scan: {
    findUnique: vi.fn(),
    update: vi.fn(async ({ data }: { data: unknown }) => data),
  },
  project: { update: vi.fn(async () => ({})) },
  scannerExecution: { create: vi.fn(async () => ({})) },
  securityIssue: {
    upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
      id: 'issue-1',
      ...create,
    })),
    findUnique: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
    update: vi.fn(async () => ({})),
  },
  findingOccurrence: { create: vi.fn(async () => ({ id: 'occ-1' })) },
  findingEvidence: { create: vi.fn(async () => ({})) },
  aiRemediation: { findUnique: vi.fn(async () => null), create: vi.fn(async () => ({})) },
  checklistItem: { findFirst: vi.fn(async () => null), create: vi.fn(async () => ({})) },
  scanAssessment: { create: vi.fn(async () => ({})) },
  notification: { create: vi.fn(async () => ({})) },
}));

const workspaceMock = vi.hoisted(() => ({
  rootDir: '/tmp/pl-test',
  sourceDir: '/tmp/pl-test/source',
  cleanup: vi.fn(async () => undefined),
}));

const scannersMock = vi.hoisted(() => ({
  runProoflayerStaticAdapter: vi.fn(),
  runSemgrepAdapter: vi.fn(async () => ({
    scannerName: 'semgrep',
    scannerVersion: null,
    status: 'UNAVAILABLE',
    durationMs: 1,
    diagnostic: 'semgrep binary not installed',
    findings: [],
  })),
  runGitleaksAdapter: vi.fn(async () => ({
    scannerName: 'gitleaks',
    scannerVersion: null,
    status: 'UNAVAILABLE',
    durationMs: 1,
    diagnostic: 'gitleaks binary not installed',
    findings: [],
  })),
  runOsvScannerAdapter: vi.fn(async () => ({
    scannerName: 'osv-scanner',
    scannerVersion: null,
    status: 'UNAVAILABLE',
    durationMs: 1,
    findings: [],
  })),
  runTrivyAdapter: vi.fn(async () => ({
    scannerName: 'trivy',
    scannerVersion: null,
    status: 'UNAVAILABLE',
    durationMs: 1,
    findings: [],
  })),
  runLivePassiveInspector: vi.fn(async () => ({
    scannerName: 'prooflayer-live-passive',
    scannerVersion: '1.0.0',
    status: 'COMPLETED',
    durationMs: 5,
    findings: [],
    metadata: { pagesDiscovered: 1, endpointsTested: 1 },
  })),
  runOwaspZapAdapter: vi.fn(async () => ({
    scannerName: 'owasp-zap',
    scannerVersion: null,
    status: 'UNAVAILABLE',
    durationMs: 1,
    findings: [],
  })),
}));

vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  writeFile: vi.fn(async () => undefined),
}));
vi.mock('@prooflayer/database', () => ({ prisma: prismaMock, Prisma: {} }));
vi.mock('@prooflayer/scanner-core', () => ({
  cloneGitHubRepository: vi.fn(),
  createIsolatedWorkspace: vi.fn(async () => workspaceMock),
  detectTechStack: vi.fn(async () => ({ languages: ['TypeScript'], frameworks: ['Express'] })),
  extractZipSafely: vi.fn(async () => ({ skippedEntries: [] })),
}));
vi.mock('@prooflayer/scanner-adapters', () => scannersMock);
vi.mock('../src/artifact-loader.js', () => ({ downloadArtifactBytes: vi.fn(async () => Buffer.from('PK\x03\x04')) }));

import { processScanJob } from '../src/processor.js';

const baseScan = {
  id: 'scan-1',
  projectId: 'proj-1',
  status: 'QUEUED',
  sourceType: 'ZIP_UPLOAD',
  assessmentType: 'SOURCE_CODE',
  branch: 'main',
  commitSha: null,
  artifactKey: 'uploads/org-1/test.zip',
  coverageDisclosure: null,
  project: { id: 'proj-1', name: 'Test App', detectedStack: null, defaultBranch: 'main', repositoryUrl: null },
  target: null,
};

const sampleFinding = normalizeFinding({
  scannerSource: 'prooflayer-static',
  scannerVersion: '1.0.0',
  ruleId: 'PL-EXPRESS-TEST',
  title: 'Unsafe SQL string concatenation',
  description: 'User input is concatenated into a SQL query.',
  severity: 'HIGH',
  confidence: 'HIGH',
  classification: 'CONFIRMED_VULNERABILITY',
  category: 'DATABASE_SECURITY',
  filePath: 'src/db/users.ts',
  lineStart: 12,
  evidence: 'const q = `SELECT * FROM users WHERE id = ${req.params.id}`',
  technicalImpact: 'An attacker can inject arbitrary SQL.',
  defaultRemediation: 'Use parameterized queries.',
  verificationSteps: ['Re-run the Prooflayer scan and confirm the issue is resolved.'],
  cweId: 'CWE-89',
});

describe('Prooflayer worker scan lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AI_PROVIDER = '';
    process.env.AI_API_KEY = '';
    scannersMock.runProoflayerStaticAdapter.mockResolvedValue({
      scannerName: 'prooflayer-static',
      scannerVersion: '1.0.0',
      status: 'COMPLETED',
      durationMs: 42,
      findings: [sampleFinding],
    });
  });

  it('executes a source ZIP scan end-to-end and persists evidence, remediation, checklist and posture', async () => {
    prismaMock.scan.findUnique.mockResolvedValue(baseScan);

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: true,
      scanners: ['prooflayer-static'],
    });

    const statuses = prismaMock.scan.update.mock.calls.map((call: [{ data: { status?: string } }]) => call[0].data.status);
    expect(statuses).toContain('PREPARING');
    expect(statuses).toContain('SCANNING');
    expect(statuses).toContain('ANALYZING');
    expect(statuses.at(-1)).toBe('COMPLETED');

    expect(prismaMock.scannerExecution.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ scannerName: 'prooflayer-static', findingsCount: 1, status: 'COMPLETED' }),
    });
    expect(prismaMock.securityIssue.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId_fingerprint: { projectId: 'proj-1', fingerprint: sampleFinding.fingerprint } },
      }),
    );
    expect(prismaMock.findingEvidence.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ scannerSource: 'prooflayer-static', evidenceText: sampleFinding.evidenceRedacted }),
    });
    expect(prismaMock.aiRemediation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ provider: 'prooflayer-deterministic', isDeterministicFallback: true }),
    });
    expect(prismaMock.checklistItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ title: `Remediate: ${sampleFinding.title}` }),
    });
    expect(prismaMock.notification.create).toHaveBeenCalledOnce();
    expect(workspaceMock.cleanup).toHaveBeenCalledOnce();
  });

  it('records UNAVAILABLE external scanners as warnings rather than fabricating findings', async () => {
    prismaMock.scan.findUnique.mockResolvedValue(baseScan);

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
    });

    expect(prismaMock.scannerExecution.create).toHaveBeenCalledTimes(5);
    const finalUpdate = prismaMock.scan.update.mock.calls.at(-1)?.[0] as { data: { warnings: string[] } };
    expect(finalUpdate.data.warnings.some((w) => w.includes('semgrep binary not installed'))).toBe(true);
  });

  it('blocks uncontrolled live DAST without verified ownership and active authorization', async () => {
    prismaMock.scan.findUnique.mockResolvedValue({
      ...baseScan,
      sourceType: 'LIVE_URL',
      assessmentType: 'LIVE_CONTROLLED_DAST',
      artifactKey: null,
      target: {
        id: 'target-1',
        url: 'https://example.com',
        verificationStatus: 'PENDING',
        allowedPaths: ['/'],
        excludedPaths: [],
        requestsPerSecond: 3,
        authorizations: [],
      },
    });

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'live',
      enableAiEnrichment: false,
    });

    const finalUpdate = prismaMock.scan.update.mock.calls.at(-1)?.[0] as { data: { status: string; errorMessage: string } };
    expect(finalUpdate.data.status).toBe('FAILED');
    expect(finalUpdate.data.errorMessage).toContain('ownership verification and active authorization required');
    expect(scannersMock.runLivePassiveInspector).not.toHaveBeenCalled();
    expect(workspaceMock.cleanup).toHaveBeenCalledOnce();
  });

  it('does not process cancelled scans', async () => {
    prismaMock.scan.findUnique.mockResolvedValue({ ...baseScan, status: 'CANCELLED' });
    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
    });
    expect(prismaMock.scan.update).not.toHaveBeenCalled();
  });
});
