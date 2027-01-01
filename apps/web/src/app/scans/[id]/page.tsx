'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { CheckCircle2, Clock3, Download, FileJson, Loader2, Radar, ShieldCheck, Sparkles, StopCircle } from 'lucide-react';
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

const ACTIVE_STATUSES = new Set(['QUEUED', 'PREPARING', 'SCANNING', 'ANALYZING']);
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

function scannerStatusLabel(status: string, overallStatus: string): string {
  if (status === 'COMPLETED') return 'Completed';
  if (status === 'UNAVAILABLE') return 'Unavailable';
  if (status === 'FAILED') return 'Failed';
  if (status === 'TIMED_OUT') return 'Timed out';
  if (status === 'SKIPPED') return 'Skipped';
  if (overallStatus === 'QUEUED' || overallStatus === 'PREPARING') return 'Queued';
  if (overallStatus === 'ANALYZING') return 'Finalizing';
  return 'Running';
}

export default function ScanDetailPage() {
  const params = useParams<{ id: string }>();
  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const loadScan = async () => {
    try {
      const res = await apiFetch<{ scan: ScanDetail }>(`/api/scans/${params.id}`);
      setScan(res.scan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load scan');
    } finally {
      setLoading(false);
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

    const stageBase: Record<string, number> = {
      QUEUED: 8,
      PREPARING: 18,
      SCANNING: 28,
      ANALYZING: 90,
      COMPLETED: 100,
      FAILED: 100,
      CANCELLED: 100,
    };
    const scannerShare = 60; // scanning phase gets most of the bar
    const scannerPortion = knownTotal > 0 ? (completedCount / knownTotal) * scannerShare : 0;
    let percent = stageBase[scan.status] ?? 10;
    if (scan.status === 'SCANNING') percent = 28 + scannerPortion;
    if (scan.status === 'ANALYZING') percent = Math.max(90, 90 + (completedCount === knownTotal ? 6 : 0));
    if (scan.status === 'COMPLETED') percent = 100;
    percent = Math.min(100, Math.max(5, Math.round(percent)));

    const phaseLabel: Record<string, string> = {
      QUEUED: 'Queued and waiting for a worker',
      PREPARING: 'Preparing workspace and fetching source',
      SCANNING: 'Running security scanners',
      ANALYZING: 'Normalizing findings and scoring risk',
      COMPLETED: 'Scan complete',
      FAILED: 'Scan failed',
      CANCELLED: 'Scan cancelled',
    };

    const phaseDetail: Record<string, string> = {
      QUEUED: 'Your assessment is in the queue. It will start automatically.',
      PREPARING: 'Prooflayer is setting up an isolated workspace and checking out the selected code.',
      SCANNING: 'Scanners are analyzing the codebase in parallel. Bigger repositories can take a few minutes.',
      ANALYZING: 'Results are being deduplicated, mapped to findings, and turned into a security posture score.',
      COMPLETED: 'All active scanners finished. Review the findings below.',
      FAILED: scan.errorMessage ?? 'The scan stopped before completion. Review the error details below.',
      CANCELLED: 'This scan was cancelled before completion.',
    };

    const startedAt = scan.startedAt ? new Date(scan.startedAt).getTime() : new Date(scan.createdAt).getTime();
    const elapsedMs = Math.max(0, now - startedAt);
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
    const currentIndex = statusOrder.indexOf(scan.status === 'FAILED' || scan.status === 'CANCELLED' ? 'SCANNING' : scan.status);

    const scannerRows = expectedNames.map((name) => {
      const ex = executionsByName.get(name);
      return {
        name,
        label: formatScannerName(name),
        status: ex?.status ?? (scan.status === 'QUEUED' || scan.status === 'PREPARING' ? 'PENDING' : scan.status === 'ANALYZING' ? 'FINALIZING' : 'RUNNING'),
        findingsCount: ex?.findingsCount ?? null,
        durationMs: ex?.durationMs ?? null,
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
      scannerRows,
      doneCount,
      totalCount: scannerRows.length,
      active: ACTIVE_STATUSES.has(scan.status),
    };
  }, [scan, now]);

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
                onClick={() => downloadAuthorizedFile(`/api/scans/${scan.id}/report.json`, `prooflayer-${scan.id}.json`)}
                className="pl-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs"
              >
                <FileJson className="h-3.5 w-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={() => downloadAuthorizedFile(`/api/scans/${scan.id}/report.pdf`, `prooflayer-${scan.id}.pdf`)}
                className="pl-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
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
                        <Radar className="h-4 w-4 text-pl-muted" />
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
                      <p className="font-mono text-lg font-semibold" style={{ color: 'var(--pl-accent-link)' }}>{progress.percent}%</p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-pl-subtle">
                  <div
                    className="h-full rounded-full transition-all duration-700 ease-out"
                    style={{
                      width: `${progress.percent}%`,
                      background: 'linear-gradient(90deg, var(--pl-accent-link), var(--pl-accent))',
                      boxShadow: progress.active ? '0 0 18px rgba(216,243,106,0.25)' : 'none',
                    }}
                  />
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {progress.steps.map((step, idx) => {
                    const done = progress.currentIndex > idx || scan.status === 'COMPLETED';
                    const current = progress.currentIndex === idx && progress.active;
                    return (
                      <div key={step.key} className="flex items-center gap-2 text-[11px]">
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full border ${done ? 'border-transparent' : 'border-pl-border'} ${current ? 'animate-pulse' : ''}`}
                          style={done || current ? { backgroundColor: 'var(--pl-accent)', color: 'var(--pl-accent-text)' } : { color: 'var(--pl-faint)' }}
                        >
                          {done ? <CheckCircle2 className="h-3 w-3" /> : current ? <Loader2 className="h-3 w-3 animate-spin" /> : <Clock3 className="h-3 w-3" />}
                        </span>
                        <span className={done || current ? 'text-pl-text' : 'text-pl-faint'}>{step.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-5">
                {progress.scannerRows.map((row) => {
                  const done = ['COMPLETED', 'UNAVAILABLE', 'FAILED', 'TIMED_OUT', 'SKIPPED'].includes(row.status);
                  const running = row.status === 'RUNNING';
                  return (
                    <div key={row.name} className="rounded-md border border-pl-border bg-pl-subtle/30 px-3 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate font-mono text-[11px] text-pl-text">{row.label}</p>
                        {done ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: row.status === 'COMPLETED' ? 'var(--pl-accent-link)' : 'var(--pl-faint)' }} />
                        ) : running ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: 'var(--pl-accent-link)' }} />
                        ) : (
                          <Clock3 className="h-3.5 w-3.5 shrink-0 text-pl-faint" />
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-pl-muted">
                        {scannerStatusLabel(row.status, scan.status)}
                        {row.findingsCount !== null && done ? ` · ${row.findingsCount} finding${row.findingsCount === 1 ? '' : 's'}` : ''}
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

          {scan.errorMessage && (
            <div className="pl-panel border-red-500/40 p-4 text-xs text-red-400" role="alert">
              Scan error: {scan.errorMessage}
            </div>
          )}

          {/* Posture + Metadata Strip */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="pl-panel p-5">
              <p className="text-xs text-pl-muted">Security Posture</p>
              <p className="mt-2 font-heading text-3xl font-semibold text-pl-text">
                {scan.postureScore !== null ? `${scan.postureScore}/100` : 'Pending'}
                {scan.postureGrade && (
                  <span className="ml-2 font-mono text-base" style={{ color: 'var(--pl-accent-link)' }}>
                    Grade {scan.postureGrade}
                  </span>
                )}
              </p>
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
              <p className="p-5 text-xs text-pl-muted">Waiting for scanner worker telemetry...</p>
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
                      <td className="px-5 py-3 font-mono text-pl-text">{ex.status}</td>
                      <td className="px-5 py-3 font-mono text-pl-text">{ex.findingsCount}</td>
                      <td className="px-5 py-3 font-mono text-pl-muted">{ex.durationMs}ms</td>
                      <td className="px-5 py-3 text-pl-muted">{ex.diagnostic ?? 'OK'}</td>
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

