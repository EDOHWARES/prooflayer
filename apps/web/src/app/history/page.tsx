'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { ScanStatusBadge, SeverityBadge } from '@/components/ui/Badges';
import { apiFetch } from '@/lib/api';

interface ScanRow {
  id: string;
  projectId: string;
  status: string;
  sourceType: string;
  assessmentType: string;
  postureScore: number | null;
  postureGrade: string | null;
  createdAt: string;
  project: { id: string; name: string };
  _count: { occurrences: number };
}

interface CompareResponse {
  baseline: { id: string; postureScore: number | null; postureGrade: string | null; createdAt: string };
  current: { id: string; postureScore: number | null; postureGrade: string | null; createdAt: string };
  scoreDelta: number | null;
  diff: {
    newIssues: Array<{ issueId: string; title: string; severity: string }>;
    resolvedIssues: Array<{ issueId: string; title: string; severity: string }>;
    persistentIssues: Array<{ issueId: string; title: string; severity: string }>;
  };
}

export default function ScanHistoryPage() {
  const [scans, setScans] = useState<ScanRow[]>([]);
  const [projectFilter, setProjectFilter] = useState('');
  const [baselineId, setBaselineId] = useState('');
  const [currentId, setCurrentId] = useState('');
  const [comparison, setComparison] = useState<CompareResponse | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ scans: ScanRow[] }>('/api/scans')
      .then((res) => {
        setScans(res.scans);
        const completed = res.scans.filter((s) => s.status === 'COMPLETED');
        if (completed.length >= 2) {
          setCurrentId(completed[0]!.id);
          setBaselineId(completed[1]!.id);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const projectIds = Array.from(new Set(scans.map((s) => s.projectId)));
  const filteredScans = projectFilter ? scans.filter((s) => s.projectId === projectFilter) : scans;

  const runCompare = async () => {
    if (!currentId || !baselineId) return;
    setCompareError(null);
    try {
      const res = await apiFetch<CompareResponse>(`/api/scans/${currentId}/compare?baselineId=${baselineId}`);
      setComparison(res);
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : 'Comparison failed');
    }
  };

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div>
          <h1 className="font-heading text-2xl font-semibold text-pl-text">Scan History &amp; Comparison</h1>
          <p className="mt-1 text-sm text-pl-muted">
            Inspect historical assessments and compare security posture changes between any two scans.
          </p>
        </div>

        {/* Comparison Controls */}
        <div className="pl-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-heading text-sm font-semibold text-pl-text">Compare Scans</h2>
            <div className="flex items-center gap-2">
              <label className="text-xs text-pl-muted">Project</label>
              <select
                value={projectFilter}
                onChange={(e) => {
                  setProjectFilter(e.target.value);
                  setComparison(null);
                  const scoped = e.target.value ? scans.filter((s) => s.projectId === e.target.value) : scans;
                  const completed = scoped.filter((s) => s.status === 'COMPLETED');
                  if (completed.length >= 2) {
                    setCurrentId(completed[0]!.id);
                    setBaselineId(completed[1]!.id);
                  }
                }}
                className="pl-input py-1.5 text-xs"
              >
                <option value="">All projects</option>
                {projectIds.map((id) => (
                  <option key={id} value={id}>
                    {scans.find((s) => s.projectId === id)?.project.name ?? id}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Baseline Scan</label>
              <select value={baselineId} onChange={(e) => setBaselineId(e.target.value)} className="pl-input">
                <option value="">Select baseline...</option>
                {filteredScans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.project.name} · {new Date(s.createdAt).toLocaleString()} ({s.postureScore ?? 'N/A'})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Current Scan</label>
              <select value={currentId} onChange={(e) => setCurrentId(e.target.value)} className="pl-input">
                <option value="">Select current...</option>
                {filteredScans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.project.name} · {new Date(s.createdAt).toLocaleString()} ({s.postureScore ?? 'N/A'})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={runCompare}
                disabled={!baselineId || !currentId}
                className="pl-btn-primary w-full py-2 text-xs"
              >
                Compare posture
              </button>
            </div>
          </div>

          {compareError && <p className="mt-3 text-xs text-red-400">{compareError}</p>}

          {comparison && (
            <div className="mt-5 grid gap-4 border-t border-pl-border pt-5 sm:grid-cols-4">
              <div className="rounded border border-pl-border bg-pl-bg p-3">
                <p className="text-xs text-pl-faint">Score Delta</p>
                <p className="mt-1 font-heading text-xl font-semibold text-pl-text">
                  {comparison.scoreDelta === null
                    ? '—'
                    : comparison.scoreDelta >= 0
                      ? `+${comparison.scoreDelta}`
                      : comparison.scoreDelta}
                </p>
              </div>
              <div className="rounded border border-pl-border bg-pl-bg p-3">
                <p className="text-xs text-pl-faint">Newly Discovered</p>
                <p className="mt-1 font-heading text-xl font-semibold text-pl-text">
                  {comparison.diff.newIssues.length}
                </p>
              </div>
              <div className="rounded border border-pl-border bg-pl-bg p-3">
                <p className="text-xs text-pl-faint">Resolved Since Baseline</p>
                <p className="mt-1 font-heading text-xl font-semibold" style={{ color: 'var(--pl-sev-resolved-fg)' }}>
                  {comparison.diff.resolvedIssues.length}
                </p>
              </div>
              <div className="rounded border border-pl-border bg-pl-bg p-3">
                <p className="text-xs text-pl-faint">Persistent Issues</p>
                <p className="mt-1 font-heading text-xl font-semibold text-pl-text">
                  {comparison.diff.persistentIssues.length}
                </p>
              </div>
            </div>
          )}

          {comparison && (comparison.diff.newIssues.length > 0 || comparison.diff.resolvedIssues.length > 0) && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded border border-pl-border bg-pl-bg p-4">
                <h3 className="text-xs font-semibold uppercase text-pl-faint">New Issues</h3>
                <ul className="mt-2 space-y-2 text-xs">
                  {comparison.diff.newIssues.map((i) => (
                    <li key={i.issueId} className="flex items-center justify-between gap-2">
                      <Link href={`/findings/${i.issueId}`} className="truncate hover:underline">
                        {i.title}
                      </Link>
                      <SeverityBadge severity={i.severity} />
                    </li>
                  ))}
                  {comparison.diff.newIssues.length === 0 && <li className="text-pl-faint">None</li>}
                </ul>
              </div>
              <div className="rounded border border-pl-border bg-pl-bg p-4">
                <h3 className="text-xs font-semibold uppercase text-pl-faint">Resolved Issues</h3>
                <ul className="mt-2 space-y-2 text-xs">
                  {comparison.diff.resolvedIssues.map((i) => (
                    <li key={i.issueId} className="flex items-center justify-between gap-2">
                      <Link href={`/findings/${i.issueId}`} className="truncate hover:underline">
                        {i.title}
                      </Link>
                      <SeverityBadge severity={i.severity} />
                    </li>
                  ))}
                  {comparison.diff.resolvedIssues.length === 0 && <li className="text-pl-faint">None</li>}
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Full History Table */}
        <div className="pl-panel overflow-x-auto">
          {loading ? (
            <div className="h-40 animate-pulse" />
          ) : filteredScans.length === 0 ? (
            <p className="p-8 text-center text-sm text-pl-muted">No scan history yet.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-pl-border bg-pl-subtle text-xs uppercase tracking-wider text-pl-faint">
                <tr>
                  <th className="px-4 py-3">Project</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Findings</th>
                  <th className="px-4 py-3">Posture</th>
                  <th className="px-4 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pl-border">
                {filteredScans.map((s) => (
                  <tr key={s.id} className="hover:bg-pl-subtle/40">
                    <td className="px-4 py-3">
                      <Link href={`/scans/${s.id}`} className="font-medium text-pl-text hover:underline">
                        {s.project.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-pl-muted">
                      {s.sourceType} / {s.assessmentType}
                    </td>
                    <td className="px-4 py-3">
                      <ScanStatusBadge status={s.status} />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-pl-text">{s._count.occurrences}</td>
                    <td className="px-4 py-3 font-mono text-xs text-pl-text">
                      {s.postureScore !== null ? `${s.postureScore}/100 (${s.postureGrade})` : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-pl-faint">
                      {new Date(s.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </DashboardShell>
  );
}

