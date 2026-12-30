'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { FindingStatusBadge, SeverityBadge } from '@/components/ui/Badges';
import { apiFetch } from '@/lib/api';

interface FindingDetail {
  id: string;
  title: string;
  description: string;
  severity: string;
  confidence: string;
  classification: string;
  category: string;
  scannerSource: string;
  ruleId: string;
  cweId: string | null;
  owaspCategory: string | null;
  filePath: string | null;
  lineStart: number | null;
  url: string | null;
  status: string;
  statusNote: string | null;
  firstDetectedAt: string;
  lastDetectedAt: string;
  project: { id: string; name: string };
  aiRemediation: {
    provider: string;
    model: string;
    isDeterministicFallback: boolean;
    summary: string;
    plainEnglish: string;
    technicalExplanation: string;
    businessImpact: string;
    confidenceNote: string;
    remediationSteps: string[];
    codeExample: string | null;
    verificationSteps: string[];
    references: string[];
  } | null;
  occurrences: Array<{
    id: string;
    createdAt: string;
    scan: { id: string; sourceType: string; assessmentType: string; branch: string | null; commitSha: string | null };
    evidence: Array<{
      scannerSource: string;
      scannerVersion: string | null;
      evidenceText: string;
      codeSnippet: string | null;
      technicalImpact: string;
    }>;
  }>;
}

const STATUS_OPTIONS = [
  'OPEN',
  'IN_PROGRESS',
  'FIXED_PENDING_VERIFICATION',
  'VERIFIED_FIXED',
  'ACCEPTED_RISK',
  'FALSE_POSITIVE',
];

export default function FindingDetailPage() {
  const params = useParams<{ id: string }>();
  const [finding, setFinding] = useState<FindingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('OPEN');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ finding: FindingDetail }>(`/api/findings/${params.id}`)
      .then((res) => {
        setFinding(res.finding);
        setStatus(res.finding.status);
        setNote(res.finding.statusNote ?? '');
      })
      .finally(() => setLoading(false));
  }, [params.id]);

  const handleStatusSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      await apiFetch(`/api/findings/${params.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, note }),
      });
      setFinding((prev) => (prev ? { ...prev, status, statusNote: note } : prev));
      setSavedMsg('Status updated.');
    } finally {
      setSaving(false);
    }
  };

  const latestEvidence = finding?.occurrences[0]?.evidence[0];

  return (
    <DashboardShell>
      {loading ? (
        <div className="pl-panel h-64 animate-pulse" />
      ) : !finding ? (
        <div className="pl-panel p-8 text-sm text-pl-muted">Finding not found.</div>
      ) : (
        <div className="space-y-6">
          <div>
            <Link href="/findings" className="inline-flex items-center gap-1.5 text-xs text-pl-muted hover:text-pl-text">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to findings explorer
            </Link>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <SeverityBadge severity={finding.severity} />
              <FindingStatusBadge status={finding.status} />
              <span className="font-mono text-xs text-pl-faint">Confidence: {finding.confidence}</span>
              {finding.cweId && <span className="font-mono text-xs text-pl-faint">{finding.cweId}</span>}
            </div>
            <h1 className="mt-2 font-heading text-2xl font-semibold text-pl-text">{finding.title}</h1>
            <p className="mt-1 font-mono text-xs text-pl-muted">
              {finding.project.name} · {finding.filePath ? `${finding.filePath}:${finding.lineStart ?? 1}` : finding.url} ·
              Scanner: {finding.scannerSource} ({finding.ruleId})
            </p>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left 8 Cols: Evidence + AI Remediation */}
            <div className="space-y-6 lg:col-span-8">
              <section className="pl-panel p-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-heading text-sm font-semibold text-pl-text">Verified Scanner Evidence</h2>
                  <span className="font-mono text-[11px] text-pl-faint">
                    {latestEvidence?.scannerSource} {latestEvidence?.scannerVersion ?? ''}
                  </span>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-pl-muted">{finding.description}</p>
                {latestEvidence && (
                  <div className="mt-4 space-y-3">
                    <div className="rounded border border-pl-border bg-pl-bg p-3 font-mono text-xs text-pl-text">
                      {latestEvidence.evidenceText}
                    </div>
                    {latestEvidence.codeSnippet && (
                      <pre className="overflow-x-auto rounded border border-pl-border bg-pl-bg p-4 font-mono text-xs text-pl-text">
                        {latestEvidence.codeSnippet}
                      </pre>
                    )}
                    <p className="text-xs text-pl-muted">
                      <strong className="text-pl-text">Technical Impact: </strong>
                      {latestEvidence.technicalImpact}
                    </p>
                  </div>
                )}
              </section>

              {finding.aiRemediation && (
                <section className="pl-panel p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-heading text-sm font-semibold text-pl-text">
                      Remediation &amp; Intelligence Guidance
                    </h2>
                    <span className="rounded border border-pl-border bg-pl-subtle px-2 py-0.5 font-mono text-[11px] text-pl-muted">
                      {finding.aiRemediation.isDeterministicFallback
                        ? 'Rule-Grounded Guidance (LLM unconfigured)'
                        : `AI: ${finding.aiRemediation.provider} / ${finding.aiRemediation.model}`}
                    </span>
                  </div>

                  <div className="mt-4 space-y-4 text-sm">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-pl-faint">Plain-English Summary</h3>
                      <p className="mt-1.5 leading-relaxed text-pl-muted">{finding.aiRemediation.plainEnglish}</p>
                    </div>

                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-pl-faint">Business Impact</h3>
                      <p className="mt-1.5 leading-relaxed text-pl-muted">{finding.aiRemediation.businessImpact}</p>
                    </div>

                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-pl-faint">Remediation Steps</h3>
                      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-pl-muted">
                        {finding.aiRemediation.remediationSteps.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ol>
                    </div>

                    {finding.aiRemediation.codeExample && (
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-pl-faint">
                          Recommended Pattern
                        </h3>
                        <pre className="mt-2 overflow-x-auto rounded border border-pl-border bg-pl-bg p-4 font-mono text-xs text-pl-text">
                          {finding.aiRemediation.codeExample}
                        </pre>
                      </div>
                    )}

                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-pl-faint">Verification Steps</h3>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-pl-muted">
                        {finding.aiRemediation.verificationSteps.map((v, idx) => (
                          <li key={idx}>{v}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* Right 4 Cols: Lifecycle & Scan History */}
            <div className="space-y-6 lg:col-span-4">
              <form onSubmit={handleStatusSave} className="pl-panel space-y-4 p-5">
                <h2 className="font-heading text-sm font-semibold text-pl-text">Issue Lifecycle</h2>
                {savedMsg && <p className="text-xs" style={{ color: 'var(--pl-sev-resolved-fg)' }}>{savedMsg}</p>}
                <div>
                  <label className="mb-1.5 block text-xs text-pl-muted">Status</label>
                  <select value={status} onChange={(e) => setStatus(e.target.value)} className="pl-input">
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-pl-muted">Triage / Verification Note</label>
                  <textarea
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="pl-input"
                    placeholder="Document fix PR or acceptance rationale..."
                  />
                </div>
                <button type="submit" disabled={saving} className="pl-btn-primary w-full py-2 text-xs">
                  {saving ? 'Updating...' : 'Update status'}
                </button>
                <p className="text-[11px] text-pl-faint">
                  Tip: Mark &quot;Fixed Pending Verification&quot; after patching, then rescan to automatically confirm
                  &quot;Verified Fixed&quot;.
                </p>
              </form>

              <div className="pl-panel p-5">
                <h2 className="font-heading text-sm font-semibold text-pl-text">Occurrence History</h2>
                <p className="mt-1 text-xs text-pl-faint">
                  First seen {new Date(finding.firstDetectedAt).toLocaleDateString()} · Last seen{' '}
                  {new Date(finding.lastDetectedAt).toLocaleDateString()}
                </p>
                <div className="mt-3 space-y-2">
                  {finding.occurrences.map((occ) => (
                    <Link
                      key={occ.id}
                      href={`/scans/${occ.scan.id}`}
                      className="block rounded border border-pl-border bg-pl-bg p-2.5 text-xs hover:border-pl-border-strong"
                    >
                      <p className="font-mono text-pl-text">
                        {occ.scan.sourceType} · {occ.scan.branch ?? 'live'}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-pl-faint">
                        {new Date(occ.createdAt).toLocaleString()}
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}

