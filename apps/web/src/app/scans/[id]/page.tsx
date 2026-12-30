'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Download, FileJson, StopCircle } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { FindingStatusBadge, ScanStatusBadge, SeverityBadge } from '@/components/ui/Badges';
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
  detectedStack: { languages?: string[]; frameworks?: string[] } | null;
  project: { id: string; name: string; repositoryUrl: string | null };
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

export default function ScanDetailPage() {
  const params = useParams<{ id: string }>();
  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
    if (['QUEUED', 'PREPARING', 'SCANNING', 'ANALYZING'].includes(scan.status)) {
      const timer = setInterval(loadScan, 2500);
      return () => clearInterval(timer);
    }
  }, [scan?.status]);

  const handleCancel = async () => {
    await apiFetch(`/api/scans/${params.id}/cancel`, { method: 'POST' });
    await loadScan();
  };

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

