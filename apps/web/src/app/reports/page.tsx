'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Download, FileJson, FileText } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { ScanStatusBadge } from '@/components/ui/Badges';
import { apiFetch, downloadAuthorizedFile } from '@/lib/api';

interface ScanReportRow {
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

export default function ReportsPage() {
  const [scans, setScans] = useState<ScanReportRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ scans: ScanReportRow[] }>('/api/scans')
      .then((res) => setScans(res.scans))
      .finally(() => setLoading(false));
  }, []);

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div>
          <h1 className="font-heading text-2xl font-semibold text-pl-text">Security Reports</h1>
          <p className="mt-1 text-sm text-pl-muted">
            Export auditable JSON and PDF reports containing posture scores, scanner execution telemetry, evidence, and
            remediation guidance.
          </p>
        </div>

        <div className="pl-panel overflow-x-auto">
          {loading ? (
            <div className="h-40 animate-pulse" />
          ) : scans.length === 0 ? (
            <div className="p-10 text-center">
              <FileText className="mx-auto h-7 w-7 text-pl-faint" />
              <p className="mt-2 text-sm text-pl-muted">Run a security scan to generate downloadable reports.</p>
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-pl-border bg-pl-subtle text-xs uppercase tracking-wider text-pl-faint">
                <tr>
                  <th className="px-4 py-3">Project</th>
                  <th className="px-4 py-3">Assessment</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Posture</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Exports</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pl-border">
                {scans.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3">
                      <Link href={`/scans/${s.id}`} className="font-medium text-pl-text hover:underline">
                        {s.project.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-pl-muted">
                      {s.sourceType} · {s.assessmentType}
                    </td>
                    <td className="px-4 py-3">
                      <ScanStatusBadge status={s.status} />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-pl-text">
                      {s.postureScore !== null ? `${s.postureScore}/100 (${s.postureGrade})` : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-pl-faint">
                      {new Date(s.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-2">
                        <button
                          type="button"
                          onClick={() => downloadAuthorizedFile(`/api/scans/${s.id}/report.json`, `prooflayer-${s.id}.json`)}
                          className="pl-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs"
                        >
                          <FileJson className="h-3.5 w-3.5" />
                          JSON
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadAuthorizedFile(`/api/scans/${s.id}/report.pdf`, `prooflayer-${s.id}.pdf`)}
                          className="pl-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs"
                        >
                          <Download className="h-3.5 w-3.5" />
                          PDF
                        </button>
                      </div>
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

