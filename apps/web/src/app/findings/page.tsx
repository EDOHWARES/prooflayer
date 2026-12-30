'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { FindingStatusBadge, SeverityBadge } from '@/components/ui/Badges';
import { apiFetch } from '@/lib/api';

interface FindingListItem {
  id: string;
  title: string;
  severity: string;
  confidence: string;
  category: string;
  status: string;
  scannerSource: string;
  filePath: string | null;
  lineStart: number | null;
  url: string | null;
  lastDetectedAt: string;
  project: { id: string; name: string };
  _count: { occurrences: number };
}

function FindingsExplorerContent() {
  const searchParams = useSearchParams();
  const [findings, setFindings] = useState<FindingListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [confidence, setConfidence] = useState('');
  const [sortBy, setSortBy] = useState('lastDetectedAt');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const projectId = searchParams.get('projectId') ?? '';

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (projectId) params.set('projectId', projectId);
    if (severity) params.set('severity', severity);
    if (status) params.set('status', status);
    if (category) params.set('category', category);
    if (confidence) params.set('confidence', confidence);
    if (search.trim()) params.set('search', search.trim());
    params.set('sortBy', sortBy);
    params.set('page', String(page));
    params.set('limit', '20');

    apiFetch<{ findings: FindingListItem[]; pagination: { total: number; totalPages: number } }>(
      `/api/findings?${params.toString()}`,
    )
      .then((res) => {
        setFindings(res.findings);
        setTotal(res.pagination.total);
        setTotalPages(res.pagination.totalPages);
      })
      .finally(() => setLoading(false));
  }, [projectId, severity, status, category, confidence, search, sortBy, page]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-pl-text">Findings Explorer</h1>
        <p className="mt-1 text-sm text-pl-muted">
          Filter, search, and triage normalized vulnerabilities across source-code and live assessments ({total} total).
        </p>
      </div>

      {/* Filters Toolbar */}
      <div className="pl-panel grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-pl-faint" />
          <input
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            className="pl-input pl-9"
            placeholder="Search title, file, rule ID, URL..."
            aria-label="Search findings"
          />
        </div>

        <select
          value={severity}
          onChange={(e) => {
            setPage(1);
            setSeverity(e.target.value);
          }}
          className="pl-input"
          aria-label="Filter by severity"
        >
          <option value="">All severities</option>
          <option value="CRITICAL">Critical</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
          <option value="INFO">Informational</option>
        </select>

        <select
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
          className="pl-input"
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          <option value="OPEN">Open</option>
          <option value="IN_PROGRESS">In Progress</option>
          <option value="FIXED_PENDING_VERIFICATION">Fixed Pending Verification</option>
          <option value="VERIFIED_FIXED">Verified Fixed</option>
          <option value="ACCEPTED_RISK">Accepted Risk</option>
          <option value="FALSE_POSITIVE">False Positive</option>
        </select>

        <select
          value={confidence}
          onChange={(e) => {
            setPage(1);
            setConfidence(e.target.value);
          }}
          className="pl-input"
          aria-label="Filter by confidence"
        >
          <option value="">All confidence</option>
          <option value="HIGH">High confidence</option>
          <option value="MEDIUM">Medium confidence</option>
          <option value="LOW">Low confidence</option>
        </select>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className="pl-input"
          aria-label="Sort findings"
        >
          <option value="lastDetectedAt">Newest detected</option>
          <option value="severity">Severity</option>
          <option value="status">Status</option>
          <option value="title">Title</option>
        </select>
      </div>

      {/* Category Pills */}
      <div className="flex flex-wrap gap-2">
        {[
          '',
          'AUTH_AUTHZ',
          'API_SECURITY',
          'DATABASE_SECURITY',
          'SECRETS_ENV',
          'DEPENDENCIES',
          'INFRA_CONFIG',
          'FRONTEND_SECURITY',
          'LIVE_TLS_TRANSPORT',
          'LIVE_HEADERS_COOKIES',
          'LIVE_EXPOSURE',
        ].map((cat) => (
          <button
            key={cat || 'ALL'}
            type="button"
            onClick={() => {
              setPage(1);
              setCategory(cat);
            }}
            className={`rounded border px-2.5 py-1 font-mono text-[11px] transition-colors ${
              category === cat
                ? 'border-pl-accent bg-pl-accent-soft text-pl-text'
                : 'border-pl-border bg-pl-surface text-pl-muted hover:text-pl-text'
            }`}
          >
            {cat ? cat.replace(/_/g, ' ') : 'ALL CATEGORIES'}
          </button>
        ))}
      </div>

      <div className="pl-panel overflow-x-auto">
        {loading ? (
          <div className="h-48 animate-pulse" />
        ) : findings.length === 0 ? (
          <div className="p-10 text-center text-sm text-pl-muted">
            No findings match the current filters.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-pl-border bg-pl-subtle text-xs uppercase tracking-wider text-pl-faint">
              <tr>
                <th className="px-4 py-3">Severity</th>
                <th className="px-4 py-3">Finding</th>
                <th className="px-4 py-3">Project</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pl-border">
              {findings.map((f) => (
                <tr key={f.id} className="hover:bg-pl-subtle/40">
                  <td className="px-4 py-3">
                    <SeverityBadge severity={f.severity} />
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/findings/${f.id}`} className="font-medium text-pl-text hover:underline">
                      {f.title}
                    </Link>
                    <p className="font-mono text-[11px] text-pl-faint">
                      {f.category} · {f._count.occurrences} occurrence(s)
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs text-pl-muted">{f.project.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-pl-muted">
                    {f.filePath ? `${f.filePath}:${f.lineStart ?? 1}` : f.url ?? 'global'}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-pl-faint">{f.scannerSource}</td>
                  <td className="px-4 py-3">
                    <FindingStatusBadge status={f.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-pl-muted">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="pl-btn-secondary px-3 py-1.5 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="pl-btn-secondary px-3 py-1.5 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function FindingsPage() {
  return (
    <DashboardShell>
      <Suspense fallback={<div className="pl-panel h-64 animate-pulse" />}>
        <FindingsExplorerContent />
      </Suspense>
    </DashboardShell>
  );
}

