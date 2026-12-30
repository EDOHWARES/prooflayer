'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, FolderGit2, Plus, ShieldCheck } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { ScanStatusBadge, SeverityBadge } from '@/components/ui/Badges';
import { apiFetch } from '@/lib/api';

interface ProjectRow {
  id: string;
  name: string;
  isDemo: boolean;
  _count: { scans: number; securityIssues: number };
  scans: Array<{
    id: string;
    status: string;
    postureScore: number | null;
    postureGrade: string | null;
    createdAt: string;
  }>;
}

interface ScanRow {
  id: string;
  status: string;
  sourceType: string;
  assessmentType: string;
  postureScore: number | null;
  postureGrade: string | null;
  createdAt: string;
  project: { id: string; name: string };
  _count: { occurrences: number };
}

interface FindingRow {
  id: string;
  title: string;
  severity: string;
  status: string;
  filePath?: string | null;
  url?: string | null;
  project: { id: string; name: string };
}

export default function DashboardOverviewPage() {
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [scans, setScans] = useState<ScanRow[]>([]);
  const [findings, setFindings] = useState<FindingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiFetch<{ projects: ProjectRow[] }>('/api/projects'),
      apiFetch<{ scans: ScanRow[] }>('/api/scans'),
      apiFetch<{ findings: FindingRow[]; pagination: { total: number } }>('/api/findings?limit=50'),
    ])
      .then(([pRes, sRes, fRes]) => {
        setProjects(pRes.projects);
        setScans(sRes.scans);
        setFindings(fRes.findings);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load dashboard data'))
      .finally(() => setLoading(false));
  }, []);

  const openFindings = findings.filter((f) => ['OPEN', 'IN_PROGRESS', 'FIXED_PENDING_VERIFICATION'].includes(f.status));
  const criticalHighCount = openFindings.filter((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH').length;
  const resolvedCount = findings.filter((f) => f.status === 'VERIFIED_FIXED').length;
  const totalTracked = findings.length;
  const remediationPct = totalTracked > 0 ? Math.round((resolvedCount / totalTracked) * 100) : 0;

  const scoredScans = scans.filter((s) => s.postureScore !== null);
  const avgPosture =
    scoredScans.length > 0
      ? Math.round(scoredScans.reduce((acc, s) => acc + (s.postureScore ?? 0), 0) / scoredScans.length)
      : null;

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="font-heading text-2xl font-semibold text-pl-text">Security Overview</h1>
            <p className="mt-1 text-sm text-pl-muted">
              Real-time posture, active findings, and scan activity across your organization.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/projects" className="pl-btn-secondary px-3.5 py-2 text-xs">
              Manage projects
            </Link>
            <Link href="/scans/new" className="pl-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs">
              <Plus className="h-3.5 w-3.5" />
              Run assessment
            </Link>
          </div>
        </div>

        {error && (
          <div className="pl-panel border-red-500/40 p-4 text-sm text-red-400" role="alert">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="pl-panel h-24 animate-pulse p-5" />
            ))}
          </div>
        ) : (
          <>
            {/* Top Metric Strip */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="pl-panel p-5">
                <p className="text-xs font-medium text-pl-muted">Projects</p>
                <p className="mt-2 font-heading text-2xl font-semibold text-pl-text">{projects.length}</p>
                <p className="mt-1 text-xs text-pl-faint">{scans.length} total scans executed</p>
              </div>

              <div className="pl-panel p-5">
                <p className="text-xs font-medium text-pl-muted">Open Findings</p>
                <p className="mt-2 font-heading text-2xl font-semibold text-pl-text">{openFindings.length}</p>
                <p className="mt-1 text-xs text-pl-faint">{criticalHighCount} Critical or High</p>
              </div>

              <div className="pl-panel p-5">
                <p className="text-xs font-medium text-pl-muted">Security Posture</p>
                <p className="mt-2 font-heading text-2xl font-semibold text-pl-text">
                  {avgPosture !== null ? `${avgPosture}/100` : '—'}
                </p>
                <p className="mt-1 text-xs text-pl-faint">
                  {avgPosture !== null ? 'Average across completed scans' : 'Run a scan to calculate score'}
                </p>
              </div>

              <div className="pl-panel p-5">
                <p className="text-xs font-medium text-pl-muted">Verified Fixed</p>
                <p className="mt-2 font-heading text-2xl font-semibold text-pl-text">{remediationPct}%</p>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pl-subtle">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${remediationPct}%`, backgroundColor: 'var(--pl-sev-resolved-fg)' }}
                  />
                </div>
              </div>
            </div>

            {/* Empty State Onboarding */}
            {projects.length === 0 ? (
              <div className="pl-panel p-10 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg border border-pl-border bg-pl-subtle">
                  <FolderGit2 className="h-5 w-5" style={{ color: 'var(--pl-accent-link)' }} />
                </div>
                <h2 className="mt-4 font-heading text-lg font-semibold text-pl-text">
                  Create your first project to start scanning
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-pl-muted">
                  Submit a GitHub repository, upload a ZIP archive, connect the Prooflayer CLI, or inspect an authorized
                  live application URL.
                </p>
                <div className="mt-6 flex justify-center gap-3">
                  <Link href="/projects" className="pl-btn-primary px-4 py-2 text-sm">
                    Create project
                  </Link>
                  <Link href="/docs" className="pl-btn-secondary px-4 py-2 text-sm">
                    Read quickstart
                  </Link>
                </div>
              </div>
            ) : (
              <div className="grid gap-6 lg:grid-cols-12">
                {/* Recent Scans */}
                <div className="pl-panel lg:col-span-7">
                  <div className="flex items-center justify-between border-b border-pl-border px-5 py-3.5">
                    <h2 className="font-heading text-sm font-semibold text-pl-text">Recent Scans</h2>
                    <Link href="/history" className="text-xs hover:underline" style={{ color: 'var(--pl-accent-link)' }}>
                      View history
                    </Link>
                  </div>
                  {scans.length === 0 ? (
                    <div className="p-8 text-center text-sm text-pl-muted">
                      No scans triggered yet.{' '}
                      <Link href="/scans/new" className="underline" style={{ color: 'var(--pl-accent-link)' }}>
                        Launch your first scan
                      </Link>
                      .
                    </div>
                  ) : (
                    <div className="divide-y divide-pl-border">
                      {scans.slice(0, 6).map((scan) => (
                        <Link
                          key={scan.id}
                          href={`/scans/${scan.id}`}
                          className="flex items-center justify-between px-5 py-3.5 transition-colors hover:bg-pl-subtle/60"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-pl-text">{scan.project.name}</p>
                            <p className="mt-0.5 font-mono text-xs text-pl-faint">
                              {scan.sourceType} · {scan.assessmentType} · {scan._count.occurrences} findings
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            {scan.postureScore !== null && (
                              <span className="font-mono text-xs text-pl-muted">{scan.postureScore}/100</span>
                            )}
                            <ScanStatusBadge status={scan.status} />
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Priority Open Findings */}
                <div className="pl-panel lg:col-span-5">
                  <div className="flex items-center justify-between border-b border-pl-border px-5 py-3.5">
                    <h2 className="font-heading text-sm font-semibold text-pl-text">Priority Open Issues</h2>
                    <Link href="/findings" className="text-xs hover:underline" style={{ color: 'var(--pl-accent-link)' }}>
                      Explorer
                    </Link>
                  </div>
                  {openFindings.length === 0 ? (
                    <div className="flex flex-col items-center p-8 text-center">
                      <ShieldCheck className="h-6 w-6" style={{ color: 'var(--pl-sev-resolved-fg)' }} />
                      <p className="mt-2 text-sm text-pl-muted">No open vulnerabilities detected.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-pl-border">
                      {openFindings.slice(0, 6).map((f) => (
                        <Link
                          key={f.id}
                          href={`/findings/${f.id}`}
                          className="flex items-center justify-between gap-3 px-5 py-3 transition-colors hover:bg-pl-subtle/60"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm text-pl-text">{f.title}</p>
                            <p className="truncate font-mono text-[11px] text-pl-faint">
                              {f.project.name} · {f.filePath ?? f.url ?? 'global'}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <SeverityBadge severity={f.severity} />
                            <ArrowRight className="h-3.5 w-3.5 text-pl-faint" />
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </DashboardShell>
  );
}

