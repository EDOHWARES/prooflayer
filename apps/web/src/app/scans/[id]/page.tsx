'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Clock3, Download, FileJson, Loader2, Radar, RefreshCw, ShieldCheck, Sparkles, StopCircle, XCircle } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { FindingStatusBadge, ScanStatusBadge, SeverityBadge } from '@/components/ui/Badges';
import { DetectedStack, DetectedStackPanel } from '@/components/ui/DetectedStackPanel';
import { apiFetch, downloadAuthorizedFile } from '@/lib/api';

interface ScanDetail {
  id: string;
  status: string;
  sourceType: string;
  assessmentType: string;
  branch: string | null;
  commitSha: string | null;
  postureScore: number | null;
  postureGrade: string | null;
  coverageDisclosure: string | null;
  errorMessage: string | null;
  failedStage: string | null;
  warnings: string[];
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  detectedStack: DetectedStack | null;
  project: { id: string; name: string; repositoryUrl: string | null; detectedStack: DetectedStack | null };
  target: { id: string; url: string; label: string } | null;
  scannerExecutions: Array<{
    id: string;
    scannerName: string;
    scannerVersion: string | null;
    status: string;
    findingsCount: number;
    durationMs: number;
    diagnostic: string | null;
  }>;
  occurrences: Array<{
    id: string;
    severity: string;
    confidence: string;
    filePath: string | null;
    lineStart: number | null;
    url: string | null;
    issue: {
      id: string;
      title: string;
      category: string;
      status: string;
      scannerSource: string;
    };
  }>;
}

interface ScanFailure {
  headline: string;
  reason: string;
  hint: string;
  category: string;
  retryable: boolean;
}

const ACTIVE_STATUSES = new Set(['QUEUED', 'PREPARING', 'SCANNING', 'ANALYZING']);
const TERMINAL_STATUSES = new Set(['FAILED', 'CANCELLED']);
const SCANNER_LABELS: Record<string, string> = {
  'prooflayer-static': 'Prooflayer Static',
  semgrep: 'Semgrep',
  gitleaks: 'Gitleaks',
  'osv-scanner': 'OSV-Scanner',
  trivy: 'Trivy',
  'live-passive': 'Live Passive Inspector',
  'owasp-zap': 'OWASP ZAP',
};
const EXPECTED_SCANNERS_BY_TYPE: Record<string, string[]> = {
  SOURCE_CODE: ['prooflayer-static', 'semgrep', 'gitleaks', 'osv-scanner', 'trivy'],
  LIVE_PASSIVE: ['live-passive', 'owasp-zap'],
  LIVE_CONTROLLED_DAST: ['live-passive', 'owasp-zap'],
  LIVE_AUTHENTICATED: ['live-passive', 'owasp-zap'],
};

function formatScannerName(name: string): string {
  return SCANNER_LABELS[name] ?? name;
}

function scannerStatusLabel(status: string, overallStatus: string, diagnostic?: string | null): string {
  if (status === 'COMPLETED') return 'Completed';
  if (status === 'UNAVAILABLE') return 'Unavailable';
  if (status === 'FAILED') return 'Failed';
  if (status === 'TIMED_OUT') return 'Timed out';
  if (status === 'SKIPPED') {
    return diagnostic?.includes('Scan stopped') || TERMINAL_STATUSES.has(overallStatus)
      ? 'Not run (scan stopped)'
      : 'Skipped';
  }
  if (status === 'NOT_RUN') return TERMINAL_STATUSES.has(overallStatus) ? 'Not run (scan stopped)' : 'Queued';
  if (TERMINAL_STATUSES.has(overallStatus)) return 'Not run (scan stopped)';
  if (overallStatus === 'QUEUED' || overallStatus === 'PREPARING') return 'Queued';
  if (overallStatus === 'ANALYZING') return 'Finalizing';
  return 'Running';
}

export default function ScanDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [failure, setFailure] = useState<ScanFailure | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const loadScan = async () => {
    try {
      const res = await apiFetch<{ scan: ScanDetail; failure: ScanFailure | null }>(`/api/scans/${params.id}`);
      setScan(res.scan);
      setFailure(res.failure);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load scan');
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = async () => {
    if (!scan) return;
    setRetrying(true);
    setRetryError(null);
    try {
      const res = await apiFetch<{ scan?: { id: string } }>(`/api/scans/${scan.id}/retry`, { method: 'POST' });
      const newScanId = res.scan?.id;
      if (newScanId) {
        router.push(`/scans/${newScanId}`);
        return;
      }
      await loadScan();
    } catch (err) {
      setRetryError(err instanceof Error ? err.message : 'Could not retry this scan');
    } finally {
      setRetrying(false);
    }
  };

  useEffect(() => {
    loadScan();
  }, [params.id]);

  useEffect(() => {
    if (!scan) return;
    if (ACTIVE_STATUSES.has(scan.status)) {
      const timer = setInterval(loadScan, 2500);
      return () => clearInterval(timer);
    }
  }, [scan?.status, params.id]);

  useEffect(() => {
    if (!scan || !ACTIVE_STATUSES.has(scan.status)) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [scan?.status]);

  const handleCancel = async () => {
    await apiFetch(`/api/scans/${params.id}/cancel`, { method: 'POST' });
    await loadScan();
  };

  const progress = useMemo(() => {
    if (!scan) return null;
    const expectedNames = EXPECTED_SCANNERS_BY_TYPE[scan.assessmentType] ?? EXPECTED_SCANNERS_BY_TYPE.SOURCE_CODE;
    const executionsByName = new Map(scan.scannerExecutions.map((ex) => [ex.scannerName, ex]));
    const completedNames = expectedNames.filter((name) => executionsByName.has(name));
    const knownTotal = Math.max(expectedNames.length, scan.scannerExecutions.length, 1);
    const completedCount = scan.status === 'COMPLETED' ? knownTotal : completedNames.length;
    const stopped = TERMINAL_STATUSES.has(scan.status) && scan.status !== 'COMPLETED';

    const stageBase: Record<string, number> = {
      QUEUED: 8,
      PREPARING: 18,
      SCANNING: 28,
      ANALYZING: 90,
      COMPLETED: 100,
    };
    const scannerShare = 60; // scanning phase gets most of the bar
    const scannerPortion = knownTotal > 0 ? (completedCount / knownTotal) * scannerShare : 0;

    // A failed or cancelled scan must never render a 100% "done" bar. Freeze at the
    // stage where it stopped, so users can tell it did not finish.
    const stoppedStage =
      scan.failedStage ??
      (scan.scannerExecutions.length > 0 || scan.detectedStack || scan.commitSha ? 'SCANNING' : 'PREPARING');
    let percent = stageBase[scan.status] ?? 10;
    if (scan.status === 'SCANNING') percent = 28 + scannerPortion;
    if (scan.status === 'ANALYZING') percent = Math.max(90, 90 + (completedCount === knownTotal ? 6 : 0));
    if (scan.status === 'COMPLETED') percent = 100;
    if (stopped) {
      percent =
        stoppedStage === 'ANALYZING'
          ? 90
          : stoppedStage === 'SCANNING'
            ? Math.min(88, 28 + scannerPortion)
            : stageBase.PREPARING!;
    }
    percent = Math.min(stopped ? 90 : 100, Math.max(5, Math.round(percent)));

    const phaseLabel: Record<string, string> = {
      QUEUED: 'Queued and waiting for a worker',
      PREPARING: 'Preparing workspace and fetching source',
      SCANNING: 'Running security scanners',
      ANALYZING: 'Normalizing findings and scoring risk',
      COMPLETED: 'Scan complete',
      FAILED: 'Scan failed — not completed',
      CANCELLED: 'Scan cancelled — not completed',
    };

    const phaseDetail: Record<string, string> = {
      QUEUED: 'Your assessment is in the queue. It will start automatically.',
      PREPARING: 'Prooflayer is setting up an isolated workspace and checking out the selected code.',
      SCANNING: 'Scanners are analyzing the codebase in parallel. Bigger repositories can take a few minutes.',
      ANALYZING: 'Results are being deduplicated, mapped to findings, and turned into a security posture score.',
      COMPLETED: 'All active scanners finished. Review the findings below.',
      FAILED: failure ? `${failure.headline}: ${failure.reason}` : (scan.errorMessage ?? 'The scan stopped before completion. Review the error details below.'),
      CANCELLED: 'This scan was cancelled before completion. Retry it whenever you are ready.',
    };

    const startedAt = scan.startedAt ? new Date(scan.startedAt).getTime() : new Date(scan.createdAt).getTime();
    const endAt = scan.completedAt ? new Date(scan.completedAt).getTime() : now;
    const elapsedMs = Math.max(0, endAt - startedAt);
    const elapsedLabel = elapsedMs < 60_000
      ? `${Math.floor(elapsedMs / 1000)}s`
      : `${Math.floor(elapsedMs / 60_000)}m ${Math.floor((elapsedMs % 60_000) / 1000)}s`;

    const steps = [
      { key: 'QUEUED', label: 'Queued' },
      { key: 'PREPARING', label: 'Prepare' },
      { key: 'SCANNING', label: 'Scan' },
      { key: 'ANALYZING', label: 'Analyze' },
      { key: 'COMPLETED', label: 'Done' },
    ];
    const statusOrder = ['QUEUED', 'PREPARING', 'SCANNING', 'ANALYZING', 'COMPLETED'];
    const currentIndex = statusOrder.indexOf(stopped ? stoppedStage : scan.status);

    const scannerRows = expectedNames.map((name) => {
      const ex = executionsByName.get(name);
      return {
        name,
        label: formatScannerName(name),
        status: ex?.status ?? (
          stopped
            ? 'NOT_RUN'
            : scan.status === 'QUEUED' || scan.status === 'PREPARING'
              ? 'PENDING'
              : scan.status === 'ANALYZING'
                ? 'FINALIZING'
                : 'RUNNING'
        ),
        findingsCount: ex?.findingsCount ?? null,
        durationMs: ex?.durationMs ?? null,
        diagnostic: ex?.diagnostic ?? null,
      };
    });
    // Include any unexpected scanner executions too (future-proof).
    for (const ex of scan.scannerExecutions) {
      if (!expectedNames.includes(ex.scannerName)) {
        scannerRows.push({
          name: ex.scannerName,
          label: formatScannerName(ex.scannerName),
          status: ex.status,
          findingsCount: ex.findingsCount,
          durationMs: ex.durationMs,
          diagnostic: ex.diagnostic,
        });
      }
    }

    const doneCount = scannerRows.filter((r) => ['COMPLETED', 'UNAVAILABLE', 'FAILED', 'TIMED_OUT', 'SKIPPED'].includes(r.status)).length;

    return {
      percent,
      phaseLabel: phaseLabel[scan.status] ?? scan.status,
      phaseDetail: phaseDetail[scan.status] ?? 'Scan is in progress.',
      elapsedLabel,
      steps,
      currentIndex,
      stopped,
      scannerRows,
      doneCount,
      totalCount: scannerRows.length,
      active: ACTIVE_STATUSES.has(scan.status),
    };
  }, [scan, failure, now]);

  return (
    <DashboardShell>
      {loading ? (
        <div className="pl-panel h-64 animate-pulse" />
      ) : error || !scan ? (
        <div className="pl-panel p-8 text-sm text-red-400">{error ?? 'Scan not found'}</div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">
                <h1 className="font-heading text-2xl font-semibold text-pl-text">{scan.project.name}</h1>
                <ScanStatusBadge status={scan.status} />
              </div>
              <p className="mt-1 font-mono text-xs text-pl-muted">
                Scan {scan.id} · {scan.sourceType} · {scan.assessmentType}
                {scan.branch ? ` · branch ${scan.branch}` : ''}
                {scan.commitSha ? ` · ${scan.commitSha.slice(0, 8)}` : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {['QUEUED', 'PREPARING', 'SCANNING', 'ANALYZING'].includes(scan.status) && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="pl-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs text-red-400"
                >
                  <StopCircle className="h-3.5 w-3.5" />
                  Cancel
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(progress?.stopped)}
                title={progress?.stopped ? 'Reports are available only for completed scans' : undefined}
                onClick={() => downloadAuthorizedFile(`/api/scans/${scan.id}/report.json`, `prooflayer-${scan.id}.json`)}
                className="pl-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FileJson className="h-3.5 w-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                disabled={Boolean(progress?.stopped)}
                title={progress?.stopped ? 'Reports are available only for completed scans' : undefined}
                onClick={() => downloadAuthorizedFile(`/api/scans/${scan.id}/report.pdf`, `prooflayer-${scan.id}.pdf`)}
                className="pl-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export PDF
              </button>
            </div>
          </div>

          {progress && (
            <div className="pl-panel overflow-hidden">
              <div className="border-b border-pl-border px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      {progress.active ? (
                        <Loader2 className="h-4 w-4 animate-spin" style={{ color: 'var(--pl-accent-link)' }} />
                      ) : scan.status === 'COMPLETED' ? (
                        <ShieldCheck className="h-4 w-4" style={{ color: 'var(--pl-accent-link)' }} />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-red-400" />
                      )}
                      <p className="font-heading text-sm font-semibold text-pl-text">{progress.phaseLabel}</p>
                    </div>
                    <p className="mt-1 text-xs text-pl-muted">{progress.phaseDetail}</p>
                  </div>
                  <div className="flex items-center gap-4 text-xs">
                    <div className="text-right">
                      <p className="font-mono text-pl-faint">Elapsed</p>
                      <p className="mt-0.5 font-medium text-pl-text">{progress.elapsedLabel}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-pl-faint">Scanners</p>
                      <p className="mt-0.5 font-medium text-pl-text">{progress.doneCount}/{progress.totalCount}</p>
                    </div>
                    <div className="min-w-[52px] text-right">
                      <p
                        className="font-mono text-lg font-semibold"
                        style={{ color: progress.stopped ? '#E57C7C' : 'var(--pl-accent-link)' }}
                        title={progress.stopped ? 'Progress stopped when the scan failed; not 100% complete' : undefined}
                      >
                        {progress.percent}%
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-pl-subtle">
                  <div
                    className="h-full rounded-full transition-all duration-700 ease-out"
                    style={{
                      width: `${progress.percent}%`,
                      background: progress.stopped
                        ? 'linear-gradient(90deg, #C94A4A, #E57C7C)'
                        : 'linear-gradient(90deg, var(--pl-accent-link), var(--pl-accent))',
                      boxShadow: progress.active ? '0 0 18px rgba(216,243,106,0.25)' : 'none',
                    }}
                  />
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {progress.steps.map((step, idx) => {
                    const done = !progress.stopped && (progress.currentIndex > idx || scan.status === 'COMPLETED');
                    const current = progress.currentIndex === idx && progress.active;
                    const failedStep = progress.stopped && progress.currentIndex === idx;
                    return (
                      <div key={step.key} className="flex items-center gap-2 text-[11px]">
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full border ${done ? 'border-transparent' : 'border-pl-border'} ${current ? 'animate-pulse' : ''}`}
                          style={done || current ? { backgroundColor: 'var(--pl-accent)', color: 'var(--pl-accent-text)' } : failedStep ? { borderColor: '#E57C7C', color: '#E57C7C' } : { color: 'var(--pl-faint)' }}
                        >
                          {done ? <CheckCircle2 className="h-3 w-3" /> : failedStep ? <XCircle className="h-3 w-3" /> : current ? <Loader2 className="h-3 w-3 animate-spin" /> : <Clock3 className="h-3 w-3" />}
                        </span>
                        <span className={done || current ? 'text-pl-text' : failedStep ? 'text-red-400' : 'text-pl-faint'}>{step.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-5">
                {progress.scannerRows.map((row) => {
                  const done = ['COMPLETED', 'UNAVAILABLE', 'FAILED', 'TIMED_OUT', 'SKIPPED'].includes(row.status);
                  const successful = row.status === 'COMPLETED';
                  const stoppedRow = ['FAILED', 'TIMED_OUT', 'SKIPPED', 'NOT_RUN'].includes(row.status) && progress.stopped;
                  const running = row.status === 'RUNNING' && progress.active;
                  return (
                    <div key={row.name} className="rounded-md border border-pl-border bg-pl-subtle/30 px-3 py-3" title={row.diagnostic ?? undefined}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate font-mono text-[11px] text-pl-text">{row.label}</p>
                        {successful ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--pl-accent-link)' }} />
                        ) : stoppedRow ? (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                        ) : done ? (
                          <Clock3 className="h-3.5 w-3.5 shrink-0 text-pl-faint" />
                        ) : running ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: 'var(--pl-accent-link)' }} />
                        ) : (
                          <Clock3 className="h-3.5 w-3.5 shrink-0 text-pl-faint" />
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-pl-muted">
                        {scannerStatusLabel(row.status, scan.status, row.diagnostic)}
                        {row.findingsCount !== null && successful ? ` · ${row.findingsCount} finding${row.findingsCount === 1 ? '' : 's'}` : ''}
                      </p>
                    </div>
                  );
                })}
              </div>

              {progress.active && (
                <div className="border-t border-pl-border px-5 py-3 text-[11px] text-pl-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--pl-accent-link)' }} />
                    Good security takes a moment. Prooflayer is checking the code from multiple angles so the results are worth trusting.
                  </span>
                </div>
              )}
            </div>
          )}

          {progress?.stopped && (
            <div className="pl-panel border border-red-500/40 p-5" role="alert">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-3xl">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
                    <h2 className="font-heading text-sm font-semibold text-pl-text">
                      {scan.status === 'FAILED'
                        ? (failure?.headline ?? 'Scan failed')
                        : 'Scan cancelled'}
                    </h2>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-pl-text">
                    {scan.status === 'FAILED'
                      ? (failure?.reason ?? scan.errorMessage ?? 'The scan stopped before completion.')
                      : 'You stopped this scan before it finished.'}
                  </p>
                  {scan.status === 'FAILED' && failure?.hint && (
                    <p className="mt-2 text-xs leading-relaxed text-pl-muted">{failure.hint}</p>
                  )}
                  {scan.errorMessage && (
                    <p className="mt-3 rounded border border-red-500/20 bg-red-500/5 px-3 py-2 font-mono text-[11px] text-red-400">
                      Technical detail: {scan.errorMessage}
                    </p>
                  )}
                  {retryError && <p className="mt-3 text-xs text-red-400">{retryError}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRetry}
                    disabled={retrying}
                    className="pl-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                    {retrying ? 'Retrying...' : 'Retry scan'}
                  </button>
                  {['ZIP_UPLOAD', 'CLI'].includes(scan.sourceType) && (
                    <Link
                      href={`/scans/new?projectId=${scan.project.id}`}
                      className="pl-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                    >
                      Upload ZIP again
                    </Link>
                  )}
                  <Link href={`/projects/${scan.project.id}`} className="pl-btn-secondary px-3.5 py-2 text-xs">
                    Project history
                  </Link>
                </div>
              </div>
            </div>
          )}

          {scan.warnings.length > 0 && !progress?.stopped && (
            <div className="pl-panel border border-amber-500/40 p-4" role="status">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="min-w-0">
                  <h2 className="font-heading text-xs font-semibold text-pl-text">
                    Partial coverage — some scanners ran with limited results
                  </h2>
                  <ul className="mt-2 space-y-1 text-xs leading-relaxed text-pl-muted">
                    {scan.warnings.map((warning, idx) => (
                      <li key={idx}>{warning}</li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[11px] text-pl-faint">
                    Findings and the security posture may omit results from degraded scanners. Retry the scan for full coverage.
                  </p>
                  <button
                    type="button"
                    onClick={handleRetry}
                    disabled={retrying}
                    className="mt-3 inline-flex items-center gap-1.5 rounded border border-amber-500/50 px-3 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-500/10 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                    {retrying ? 'Retrying...' : 'Retry scan'}
                  </button>
                  {retryError && <p className="mt-2 text-xs text-red-400">{retryError}</p>}
                </div>
              </div>
            </div>
          )}

          {/* Posture + Metadata Strip */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="pl-panel p-5">
              <p className="text-xs text-pl-muted">Security Posture</p>
              <p className="mt-2 font-heading text-3xl font-semibold text-pl-text">
                {scan.postureScore !== null ? `${scan.postureScore}/100` : progress?.stopped ? 'Not scored' : 'Pending'}
                {scan.postureGrade && (
                  <span className="ml-2 font-mono text-base" style={{ color: 'var(--pl-accent-link)' }}>
                    Grade {scan.postureGrade}
                  </span>
                )}
              </p>
              {progress?.stopped && <p className="mt-1 text-[11px] text-pl-faint">No score because this scan did not finish.</p>}
            </div>
            <div className="pl-panel p-5">
              <p className="text-xs text-pl-muted">Findings Detected</p>
              <p className="mt-2 font-heading text-3xl font-semibold text-pl-text">{scan.occurrences.length}</p>
            </div>
            <div className="pl-panel p-5">
              <p className="text-xs text-pl-muted">Target / Scope</p>
              <p className="mt-2 truncate font-mono text-xs text-pl-text">
                {scan.target?.url || scan.project.repositoryUrl || 'Uploaded Source Archive'}
              </p>
              {scan.coverageDisclosure && (
                <p className="mt-2 text-[11px] leading-relaxed text-pl-faint">{scan.coverageDisclosure}</p>
              )}
            </div>
          </div>

          <DetectedStackPanel
            stack={scan.detectedStack ?? scan.project.detectedStack}
            title="Detected Tech Stack"
          />

          {/* Scanner Execution Summary */}
          <div className="pl-panel overflow-x-auto">
            <div className="border-b border-pl-border px-5 py-3.5">
              <h2 className="font-heading text-sm font-semibold text-pl-text">Scanner Execution Summary</h2>
            </div>
            {scan.scannerExecutions.length === 0 ? (
              <p className="p-5 text-xs text-pl-muted">
                {progress?.stopped
                  ? 'No scanner telemetry was recorded because the scan stopped before scanners ran. Retry the scan to run them again.'
                  : 'Waiting for scanner worker telemetry...'}
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-pl-border bg-pl-subtle uppercase tracking-wider text-pl-faint">
                  <tr>
                    <th className="px-5 py-2.5">Scanner</th>
                    <th className="px-5 py-2.5">Version</th>
                    <th className="px-5 py-2.5">Status</th>
                    <th className="px-5 py-2.5">Findings</th>
                    <th className="px-5 py-2.5">Duration</th>
                    <th className="px-5 py-2.5">Diagnostic</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pl-border">
                  {scan.scannerExecutions.map((ex) => (
                    <tr key={ex.id}>
                      <td className="px-5 py-3 font-mono font-medium text-pl-text">{ex.scannerName}</td>
                      <td className="px-5 py-3 font-mono text-pl-muted">{ex.scannerVersion ?? '—'}</td>
                      <td
                        className={`px-5 py-3 font-mono ${
                          ex.status === 'COMPLETED'
                            ? ''
                            : ['TIMED_OUT', 'FAILED'].includes(ex.status)
                              ? 'text-amber-400'
                              : 'text-pl-muted'
                        }`}
                      >
                        {ex.status}
                      </td>
                      <td className="px-5 py-3 font-mono text-pl-text">{ex.findingsCount}</td>
                      <td className="px-5 py-3 font-mono text-pl-muted">{ex.durationMs}ms</td>
                      <td className="max-w-md break-words px-5 py-3 text-pl-muted">{ex.diagnostic ?? 'OK'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Findings List */}
          <div className="pl-panel overflow-x-auto">
            <div className="border-b border-pl-border px-5 py-3.5">
              <h2 className="font-heading text-sm font-semibold text-pl-text">Scan Findings</h2>
            </div>
            {scan.occurrences.length === 0 ? (
              <p className="p-6 text-sm text-pl-muted">
                {scan.status === 'COMPLETED'
                  ? 'No vulnerabilities were reported by active scanners in this scan.'
                  : progress?.stopped
                    ? 'No complete findings — this scan stopped before analysis finished. Retry the scan for full results.'
                    : 'Findings will appear as the worker completes analysis.'}
              </p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-pl-border bg-pl-subtle text-xs uppercase tracking-wider text-pl-faint">
                  <tr>
                    <th className="px-5 py-2.5">Severity</th>
                    <th className="px-5 py-2.5">Issue</th>
                    <th className="px-5 py-2.5">Location</th>
                    <th className="px-5 py-2.5">Scanner</th>
                    <th className="px-5 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pl-border">
                  {scan.occurrences.map((occ) => (
                    <tr key={occ.id} className="hover:bg-pl-subtle/40">
                      <td className="px-5 py-3">
                        <SeverityBadge severity={occ.severity} />
                      </td>
                      <td className="px-5 py-3">
                        <Link href={`/findings/${occ.issue.id}`} className="font-medium text-pl-text hover:underline">
                          {occ.issue.title}
                        </Link>
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-pl-muted">
                        {occ.filePath ? `${occ.filePath}:${occ.lineStart ?? 1}` : occ.url ?? 'global'}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-pl-faint">{occ.issue.scannerSource}</td>
                      <td className="px-5 py-3">
                        <FindingStatusBadge status={occ.issue.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </DashboardShell>
  );
}

