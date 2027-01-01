'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowDownRight, ArrowUpRight, Minus, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';

export interface SecurityHistoryEntry {
  id: string;
  createdAt: string;
  completedAt: string | null;
  sourceType: string;
  assessmentType: string;
  branch: string | null;
  commitSha: string | null;
  postureScore: number | null;
  postureGrade: string | null;
  scoreDeltaFromPrevious: number | null;
  scoreDeltaFromBaseline: number | null;
  findingsCount: number;
  newIssues: number;
  resolvedIssues: number;
  persistentIssues: number;
  newIssuesSinceBaseline: number;
  resolvedIssuesSinceBaseline: number;
  verifiedFixedOnRescan: number;
  warnings: string[];
}

export interface ProjectSecurityHistoryData {
  project: { id: string; name: string; repositoryUrl: string | null; defaultBranch: string };
  summary: {
    completedScans: number;
    baselineScore: number | null;
    baselineGrade: string | null;
    latestScore: number | null;
    latestGrade: string | null;
    bestScore: number | null;
    scoreChangeFromBaseline: number | null;
    verifiedFixedIssues: number;
    pendingVerificationIssues: number;
    activeIssues: number;
    totalResolvedAcrossScans: number;
    needsRescan: boolean;
  };
  timeline: SecurityHistoryEntry[];
}

interface CompareResponse {
  baseline: { id: string; postureScore: number | null; createdAt: string };
  current: { id: string; postureScore: number | null; createdAt: string };
  scoreDelta: number | null;
  diff: {
    newIssues: Array<{ issueId: string; title: string; severity: string }>;
    resolvedIssues: Array<{ issueId: string; title: string; severity: string }>;
    persistentIssues: Array<{ issueId: string; title: string; severity: string }>;
  };
}

function DeltaBadge({ delta }: { delta: number | null }) {
  if (delta === null || delta === 0) {
    return (
      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-pl-faint">
        <Minus className="h-3 w-3" />
        {delta === null ? '—' : '0'}
      </span>
    );
  }
  const improved = delta > 0;
  return (
    <span
      className="inline-flex items-center gap-0.5 font-mono text-[11px]"
      style={{ color: improved ? 'var(--pl-accent-link)' : '#f87171' }}
    >
      {improved ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {improved ? '+' : ''}
      {delta}
    </span>
  );
}

export function ProjectSecurityHistory({ history }: { history: ProjectSecurityHistoryData }) {
  const { project, summary, timeline } = history;
  const [baselineId, setBaselineId] = useState(timeline[timeline.length - 1]?.id ?? '');
  const [currentId, setCurrentId] = useState(timeline[0]?.id ?? '');
  const [comparison, setComparison] = useState<CompareResponse | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);

  const chronological = useMemo(() => [...timeline].reverse(), [timeline]);

  const runCompare = async () => {
    if (!baselineId || !currentId) return;
    setComparing(true);
    setCompareError(null);
    try {
      const res = await apiFetch<CompareResponse>(
        `/api/scans/${currentId}/compare?baselineId=${baselineId}`,
      );
      setComparison(res);
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : 'Comparison failed');
    } finally {
      setComparing(false);
    }
  };

  return (
    <section className="pl-panel p-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-pl-border pb-4">
        <div>
          <h2 className="font-heading text-sm font-semibold text-pl-text">Security Posture History</h2>
          <p className="mt-1 text-xs text-pl-muted">
            Individual score timeline for this project. Apply a recommended fix, mark the finding as Fixed Pending
            Verification, then re-scan to confirm improvement.
          </p>
        </div>
        <Link
          href={`/scans/new?projectId=${project.id}`}
          className="pl-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
        >
          {summary.needsRescan ? <RefreshCw className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {summary.needsRescan ? 'Re-scan to verify fixes' : 'Re-scan project'}
        </Link>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded border border-pl-border bg-pl-bg p-3">
          <p className="text-[11px] text-pl-faint">Latest posture</p>
          <p className="mt-1 font-heading text-2xl font-semibold text-pl-text">
            {summary.latestScore !== null ? `${summary.latestScore}/100` : '—'}
            {summary.latestGrade && (
              <span className="ml-1.5 font-mono text-sm" style={{ color: 'var(--pl-accent-link)' }}>
                {summary.latestGrade}
              </span>
            )}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-pl-faint">
            {summary.completedScans} completed {summary.completedScans === 1 ? 'scan' : 'scans'}
          </p>
        </div>
        <div className="rounded border border-pl-border bg-pl-bg p-3">
          <p className="text-[11px] text-pl-faint">Change since first scan</p>
          <p className="mt-1 font-heading text-2xl font-semibold text-pl-text">
            {summary.scoreChangeFromBaseline === null ? '—' : <DeltaBadge delta={summary.scoreChangeFromBaseline} />}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-pl-faint">
            Baseline {summary.baselineScore ?? '—'}/100 · Best {summary.bestScore ?? '—'}/100
          </p>
        </div>
        <div className="rounded border border-pl-border bg-pl-bg p-3">
          <p className="text-[11px] text-pl-faint">Verified fixed</p>
          <p className="mt-1 font-heading text-2xl font-semibold text-pl-text">
            <ShieldCheck className="mr-1 inline h-5 w-5" style={{ color: 'var(--pl-accent-link)' }} />
            {summary.verifiedFixedIssues}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-pl-faint">
            {summary.totalResolvedAcrossScans} resolved across scans
          </p>
        </div>
        <div className="rounded border border-pl-border bg-pl-bg p-3">
          <p className="text-[11px] text-pl-faint">Awaiting verification</p>
          <p className="mt-1 font-heading text-2xl font-semibold text-pl-text">
            {summary.pendingVerificationIssues}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-pl-faint">
            {summary.needsRescan
              ? 'Re-scan to verify these fixes'
              : `${summary.activeIssues} active issue${summary.activeIssues === 1 ? '' : 's'}`}
          </p>
        </div>
      </div>

      {chronological.length > 0 && (
        <div className="mt-5">
          <p className="font-mono text-[10px] uppercase tracking-wider text-pl-faint">Score trend</p>
          <div className="mt-3 space-y-2">
            {chronological.map((entry, index) => (
              <Link
                key={entry.id}
                href={`/scans/${entry.id}`}
                className="flex items-center gap-3 rounded border border-transparent px-2 py-1.5 hover:border-pl-border hover:bg-pl-subtle/50"
              >
                <span className="w-6 font-mono text-[10px] text-pl-faint">#{index + 1}</span>
                <div className="h-3 flex-1 overflow-hidden rounded-sm bg-pl-subtle">
                  <div
                    className="h-full rounded-sm transition-all"
                    style={{
                      width: `${entry.postureScore ?? 0}%`,
                      backgroundColor: entry.scoreDeltaFromPrevious && entry.scoreDeltaFromPrevious > 0
                        ? 'var(--pl-accent-link)'
                        : 'var(--pl-accent)',
                      opacity: index === chronological.length - 1 ? 1 : 0.65,
                    }}
                  />
                </div>
                <div className="flex w-44 items-center justify-end gap-2 font-mono text-[11px] text-pl-muted">
                  <span className="text-pl-text">{entry.postureScore ?? '—'}</span>
                  <DeltaBadge delta={entry.scoreDeltaFromPrevious} />
                  <span className="text-pl-faint">{new Date(entry.createdAt).toLocaleDateString()}</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {timeline.length > 0 && (
        <div className="mt-5 border-t border-pl-border pt-4">
          <h3 className="font-heading text-xs font-semibold text-pl-text">Compare scans for this project</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] text-pl-faint">Baseline scan</label>
              <select value={baselineId} onChange={(e) => setBaselineId(e.target.value)} className="pl-input">
                {timeline.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {new Date(entry.createdAt).toLocaleString()} ({entry.postureScore ?? 'N/A'})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-pl-faint">Newer scan</label>
              <select value={currentId} onChange={(e) => setCurrentId(e.target.value)} className="pl-input">
                {timeline.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {new Date(entry.createdAt).toLocaleString()} ({entry.postureScore ?? 'N/A'})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={runCompare}
                disabled={!baselineId || !currentId || comparing}
                className="pl-btn-secondary w-full py-2 text-xs"
              >
                {comparing ? 'Comparing...' : 'Compare posture'}
              </button>
            </div>
          </div>
          {compareError && <p className="mt-2 text-xs text-red-400">{compareError}</p>}
          {comparison && (
            <div className="mt-4 grid gap-3 sm:grid-cols-4">
              <div className="rounded border border-pl-border bg-pl-bg p-3">
                <p className="text-[11px] text-pl-faint">Score delta</p>
                <p className="mt-1 font-heading text-xl font-semibold text-pl-text">
                  <DeltaBadge delta={comparison.scoreDelta} />
                </p>
              </div>
              <div className="rounded border border-pl-border bg-pl-bg p-3">
                <p className="text-[11px] text-pl-faint">Resolved issues</p>
                <p className="mt-1 font-heading text-xl font-semibold text-pl-text">
                  {comparison.diff.resolvedIssues.length}
                </p>
                {comparison.diff.resolvedIssues[0] && (
                  <p className="mt-1 truncate font-mono text-[10px] text-pl-faint" title={comparison.diff.resolvedIssues[0].title}>
                    {comparison.diff.resolvedIssues[0].title}
                  </p>
                )}
              </div>
              <div className="rounded border border-pl-border bg-pl-bg p-3">
                <p className="text-[11px] text-pl-faint">New issues</p>
                <p className="mt-1 font-heading text-xl font-semibold text-pl-text">
                  {comparison.diff.newIssues.length}
                </p>
              </div>
              <div className="rounded border border-pl-border bg-pl-bg p-3">
                <p className="text-[11px] text-pl-faint">Still present</p>
                <p className="mt-1 font-heading text-xl font-semibold text-pl-text">
                  {comparison.diff.persistentIssues.length}
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
