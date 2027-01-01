import { normalizeFinding } from '@prooflayer/findings';
import { cloneGitHubRepository, encryptSensitiveString, GitHubApiError, getRepositoryMetadata } from '@prooflayer/scanner-core';
import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  scan: {
    findUnique: vi.fn(),
    update: vi.fn(async ({ data }: { data: unknown }) => data),
  },
  gitHubInstallation: {
    findFirst: vi.fn(),
    update: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({})),
  },
  project: { update: vi.fn(async () => ({})) },
  scannerExecution: {
    create: vi.fn(async () => ({})),
    findMany: vi.fn(async () => []),
  },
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
vi.mock('@prooflayer/scanner-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@prooflayer/scanner-core')>()),
  cloneGitHubRepository: vi.fn(),
  getRepositoryMetadata: vi.fn(async () => ({
    id: 1,
    name: 'private-api',
    full_name: 'acme/private-api',
    private: true,
    html_url: 'https://github.com/acme/private-api',
    default_branch: 'main',
    description: null,
    updated_at: null,
    owner: { login: 'acme', type: 'Organization' },
  })),
  createIsolatedWorkspace: vi.fn(async () => workspaceMock),
  detectTechStack: vi.fn(async () => ({ languages: ['TypeScript'], frameworks: ['Express'] })),
  extractZipSafely: vi.fn(async () => ({ skippedEntries: [], unwrappedRoots: [] })),
}));
vi.mock('@prooflayer/scanner-adapters', () => scannersMock);
vi.mock('../src/artifact-loader.js', () => ({
  downloadArtifactBytes: vi.fn(async () => Buffer.from('PK\x03\x04')),
  deleteUploadArtifact: vi.fn(async () => undefined),
}));

import { deleteUploadArtifact, downloadArtifactBytes } from '../src/artifact-loader.js';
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
    expect(statuses.filter(Boolean).at(-1)).toBe('COMPLETED');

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
    expect(downloadArtifactBytes).toHaveBeenCalledWith(baseScan.artifactKey);
    expect(deleteUploadArtifact).toHaveBeenCalledWith(baseScan.artifactKey);
    expect(prismaMock.scan.update).toHaveBeenCalledWith({
      where: { id: 'scan-1' },
      data: { artifactDeletedAt: expect.any(Date) },
    });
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
    const warningUpdates = prismaMock.scan.update.mock.calls
      .map((call: [{ data: { warnings?: string[] } }]) => call[0].data.warnings)
      .filter((warnings: string[] | undefined): warnings is string[] => Array.isArray(warnings));
    expect(warningUpdates.at(-1)?.some((w) => w.includes('semgrep binary not installed'))).toBe(true);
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

  it('clones a connected private repository with the decrypted installation token and records exact commit SHA', async () => {
    vi.mocked(cloneGitHubRepository).mockResolvedValue({
      commitSha: 'f'.repeat(40),
      branch: 'release',
    });
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue({
      id: 'inst-row-1',
      installationId: '123456',
      organizationId: 'org-1',
      encryptedAccessToken: encryptSensitiveString('ghs_private_repo_token'),
      tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    prismaMock.scan.findUnique.mockResolvedValue({
      ...baseScan,
      sourceType: 'GITHUB',
      artifactKey: null,
      branch: 'release',
      repositoryUrl: 'https://github.com/acme/private-api',
      installationId: '123456',
      project: { ...baseScan.project, repositoryUrl: 'https://github.com/acme/public-api' },
    });

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
      scanners: ['prooflayer-static'],
    });

    expect(prismaMock.gitHubInstallation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ installationId: '123456', organizationId: 'org-1', revokedAt: null }),
      }),
    );
    expect(cloneGitHubRepository).toHaveBeenCalledWith({
      repositoryUrl: 'https://github.com/acme/private-api',
      branch: 'release',
      destDir: workspaceMock.sourceDir,
      accessToken: 'ghs_private_repo_token',
    });
    const scanUpdates = prismaMock.scan.update.mock.calls.map((call: [{ data: { commitSha?: string } }]) => call[0].data);
    expect(scanUpdates.some((u) => u.commitSha === 'f'.repeat(40))).toBe(true);
  });

  it('uses the organization installation token for an organization-owned private repository', async () => {
    vi.mocked(cloneGitHubRepository).mockResolvedValue({ commitSha: 'c'.repeat(40), branch: 'main' });
    vi.mocked(getRepositoryMetadata).mockResolvedValueOnce({
      id: 42,
      name: 'Bault',
      full_name: 'BAULTIFY/Bault',
      private: true,
      html_url: 'https://github.com/BAULTIFY/Bault',
      default_branch: 'main',
      description: null,
      updated_at: null,
      owner: { login: 'BAULTIFY', type: 'Organization' },
    });
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue({
      id: 'inst-row-org',
      installationId: '654321',
      organizationId: 'org-1',
      accountLogin: 'BAULTIFY',
      accountType: 'Organization',
      encryptedAccessToken: encryptSensitiveString('ghs_org_installation_token'),
      tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    prismaMock.scan.findUnique.mockResolvedValue({
      ...baseScan,
      sourceType: 'GITHUB',
      artifactKey: null,
      branch: 'main',
      repositoryUrl: 'https://github.com/BAULTIFY/Bault',
      repositoryOwner: 'BAULTIFY',
      repositoryName: 'Bault',
      installationId: '654321',
    });

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
      scanners: ['prooflayer-static'],
    });

    expect(getRepositoryMetadata).toHaveBeenCalledWith('ghs_org_installation_token', 'BAULTIFY', 'Bault');
    expect(cloneGitHubRepository).toHaveBeenCalledWith(
      expect.objectContaining({
        repositoryUrl: 'https://github.com/BAULTIFY/Bault',
        accessToken: 'ghs_org_installation_token',
      }),
    );
  });

  it('fails cleanly when the pinned installation no longer has access to the repository', async () => {
    vi.mocked(getRepositoryMetadata).mockRejectedValueOnce(new GitHubApiError('Not Found', 404));
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue({
      id: 'inst-row-1',
      installationId: '123456',
      organizationId: 'org-1',
      encryptedAccessToken: encryptSensitiveString('ghs_token'),
      tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });
    prismaMock.scan.findUnique.mockResolvedValue({
      ...baseScan,
      sourceType: 'GITHUB',
      artifactKey: null,
      repositoryUrl: 'https://github.com/acme/private-api',
      installationId: '123456',
    });

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
    });

    const finalUpdate = prismaMock.scan.update.mock.calls.find(
      ([call]) => (call as { data?: { status?: string } }).data?.status === 'FAILED',
    )?.[0] as { data: { status: string; errorMessage: string; failedStage: string } };
    expect(finalUpdate.data.status).toBe('FAILED');
    expect(finalUpdate.data.errorMessage).toContain('cannot access');
    expect(finalUpdate.data.failedStage).toBe('PREPARING');
    expect(prismaMock.scannerExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'SKIPPED' }) }),
    );
    expect(cloneGitHubRepository).not.toHaveBeenCalled();
  });

  it('keeps manual public GitHub cloning functional without an installation token', async () => {
    vi.mocked(cloneGitHubRepository).mockResolvedValue({
      commitSha: 'a'.repeat(40),
      branch: 'main',
    });
    prismaMock.scan.findUnique.mockResolvedValue({
      ...baseScan,
      sourceType: 'GITHUB',
      artifactKey: null,
      repositoryUrl: 'https://github.com/acme/public-api',
      installationId: null,
      project: { ...baseScan.project, repositoryUrl: 'https://github.com/acme/public-api' },
    });

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
      scanners: ['prooflayer-static'],
    });

    expect(cloneGitHubRepository).toHaveBeenCalledWith({
      repositoryUrl: 'https://github.com/acme/public-api',
      branch: 'main',
      destDir: workspaceMock.sourceDir,
      accessToken: undefined,
    });
    expect(prismaMock.gitHubInstallation.findFirst).not.toHaveBeenCalled();
  });

  it('fails a connected scan cleanly when the GitHub installation was revoked', async () => {
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue(null);
    prismaMock.scan.findUnique.mockResolvedValue({
      ...baseScan,
      sourceType: 'GITHUB',
      artifactKey: null,
      repositoryUrl: 'https://github.com/acme/private-api',
      installationId: '123456',
    });

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
    });

    const finalUpdate = prismaMock.scan.update.mock.calls.at(-1)?.[0] as { data: { status: string; errorMessage: string } };
    expect(finalUpdate.data.status).toBe('FAILED');
    expect(finalUpdate.data.errorMessage).toContain('revoked');
    expect(cloneGitHubRepository).not.toHaveBeenCalled();
    expect(workspaceMock.cleanup).toHaveBeenCalledOnce();
  });

  it('refreshes an expired installation token inside the worker using the shared encrypted store', async () => {
    vi.mocked(cloneGitHubRepository).mockResolvedValue({
      commitSha: 'b'.repeat(40),
      branch: 'main',
    });
    prismaMock.gitHubInstallation.findFirst.mockResolvedValue({
      id: 'inst-row-2',
      installationId: '123456',
      organizationId: 'org-1',
      encryptedAccessToken: encryptSensitiveString('ghs_expired'),
      tokenExpiresAt: new Date(Date.now() - 60_000),
    });
    prismaMock.scan.findUnique.mockResolvedValue({
      ...baseScan,
      sourceType: 'GITHUB',
      artifactKey: null,
      repositoryUrl: 'https://github.com/acme/private-api',
      installationId: '123456',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 201,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            token: 'ghs_refreshed_token',
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
            permissions: { contents: 'read', metadata: 'read' },
            repository_selection: 'ALL',
          }),
      })),
    );
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.GITHUB_APP_ID = '12345';
    process.env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
      scanners: ['prooflayer-static'],
    });

    expect(prismaMock.gitHubInstallation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'inst-row-2' },
        data: expect.objectContaining({ encryptedAccessToken: expect.stringContaining(':') }),
      }),
    );
    expect(cloneGitHubRepository).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'ghs_refreshed_token' }),
    );
    vi.unstubAllGlobals();
    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
  });

  it('passes the configured scanner timeout and discloses degraded coverage on timeout', async () => {
    process.env.SCANNER_TIMEOUT_MS = '240000';
    prismaMock.scan.findUnique.mockResolvedValue(baseScan);
    scannersMock.runSemgrepAdapter.mockResolvedValueOnce({
      scannerName: 'semgrep',
      scannerVersion: '1.190.0',
      status: 'TIMED_OUT',
      durationMs: 240000,
      diagnostic: 'Semgrep execution exceeded configured timeout (240000ms).',
      findings: [],
    });

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
      scanners: ['semgrep'],
    });

    expect(scannersMock.runSemgrepAdapter).toHaveBeenCalledWith({
      sourceDir: workspaceMock.sourceDir,
      timeoutMs: 240000,
    });
    const completed = prismaMock.scan.update.mock.calls.find(
      ([call]) => (call as { data?: { status?: string } }).data?.status === 'COMPLETED',
    )?.[0] as { data: { warnings: string[]; coverageDisclosure: string } };
    expect(completed.data.warnings.join(' ')).toContain('semgrep (timed_out)');
    expect(completed.data.coverageDisclosure).toContain('Partial coverage: semgrep timed_out');
    delete process.env.SCANNER_TIMEOUT_MS;
  });

  it('discloses limited coverage when Semgrep falls back to offline rules', async () => {
    prismaMock.scan.findUnique.mockResolvedValue(baseScan);
    scannersMock.runSemgrepAdapter.mockResolvedValueOnce({
      scannerName: 'semgrep',
      scannerVersion: '1.190.0',
      status: 'COMPLETED',
      durationMs: 45_000,
      diagnostic: 'Completed with bundled offline Semgrep rules because the registry ruleset timed out.',
      findings: [],
    });

    await processScanJob({
      scanId: 'scan-1',
      projectId: 'proj-1',
      organizationId: 'org-1',
      kind: 'source',
      enableAiEnrichment: false,
      scanners: ['semgrep'],
    });

    const completed = prismaMock.scan.update.mock.calls.find(
      ([call]) => (call as { data?: { status?: string } }).data?.status === 'COMPLETED',
    )?.[0] as { data: { warnings: string[]; coverageDisclosure: string } };
    expect(completed.data.warnings.join(' ')).toContain('semgrep (limited coverage)');
    expect(completed.data.coverageDisclosure).toContain('semgrep limited coverage');
  });
});
