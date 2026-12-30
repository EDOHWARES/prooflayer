'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Globe, ShieldAlert } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { apiFetch } from '@/lib/api';

interface ProjectOpt {
  id: string;
  name: string;
}

interface LiveTargetRow {
  id: string;
  label: string;
  url: string;
  hostname: string;
  verificationMethod: string;
  verificationToken: string;
  verificationStatus: string;
  requestsPerSecond: number;
  project: { id: string; name: string };
  authorizations: Array<{
    id: string;
    assessmentLevel: string;
    scopeNotes: string;
    expiresAt: string;
    revokedAt: string | null;
  }>;
}

export default function LiveTargetsPage() {
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [targets, setTargets] = useState<LiveTargetRow[]>([]);
  const [projectId, setProjectId] = useState('');
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [method, setMethod] = useState<'WELL_KNOWN_FILE' | 'DNS_TXT' | 'META_TAG'>('WELL_KNOWN_FILE');
  const [rps, setRps] = useState(3);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [authTargetId, setAuthTargetId] = useState<string | null>(null);
  const [authScope, setAuthScope] = useState('Authorized staging assessment within approved URL prefix.');
  const [authDays, setAuthDays] = useState(14);

  const loadData = async () => {
    const [pRes, tRes] = await Promise.all([
      apiFetch<{ projects: ProjectOpt[] }>('/api/projects'),
      apiFetch<{ targets: LiveTargetRow[] }>('/api/live-targets'),
    ]);
    setProjects(pRes.projects);
    setTargets(tRes.targets);
    if (!projectId && pRes.projects[0]) setProjectId(pRes.projects[0].id);
  };

  useEffect(() => {
    loadData().catch(() => undefined);
  }, []);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/live-targets', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          url,
          label: label || undefined,
          verificationMethod: method,
          requestsPerSecond: rps,
        }),
      });
      setUrl('');
      setLabel('');
      setStatusMsg('Live target registered. Complete ownership verification below before enabling active DAST.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register live target');
    }
  };

  const handleVerify = async (id: string) => {
    setError(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ verified: boolean; detail: string }>(`/api/live-targets/${id}/verify`, {
        method: 'POST',
      });
      setStatusMsg(res.detail);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification check failed');
    }
  };

  const handleGrantAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authTargetId) return;
    setError(null);
    try {
      await apiFetch(`/api/live-targets/${authTargetId}/authorizations`, {
        method: 'POST',
        body: JSON.stringify({
          assessmentLevel: 'LIVE_CONTROLLED_DAST',
          scopeNotes: authScope,
          expiresInDays: authDays,
          confirmedOwnership: true,
        }),
      });
      setAuthTargetId(null);
      setStatusMsg('Time-bounded DAST authorization granted and recorded in audit log.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to grant authorization');
    }
  };

  const handleRevoke = async (targetId: string, authId: string) => {
    await apiFetch(`/api/live-targets/${targetId}/authorizations/${authId}/revoke`, { method: 'POST' });
    await loadData();
  };

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div>
          <h1 className="font-heading text-2xl font-semibold text-pl-text">Live Assessment Targets &amp; Authorization</h1>
          <p className="mt-1 text-sm text-pl-muted">
            Verify domain ownership and manage time-bounded authorization records. Private, loopback, and metadata IPs
            are strictly blocked by SSRF protections.
          </p>
        </div>

        {error && (
          <div className="pl-panel border-red-500/40 p-3.5 text-xs text-red-400" role="alert">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="pl-panel border-pl-accent/50 p-3.5 text-xs text-pl-text">{statusMsg}</div>
        )}

        <form onSubmit={handleRegister} className="pl-panel space-y-4 p-6">
          <h2 className="font-heading text-base font-semibold text-pl-text">Register Live Target</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Project</label>
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="pl-input" required>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="lg:col-span-2">
              <label className="mb-1 block text-xs text-pl-muted">Target URL</label>
              <input
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="pl-input"
                placeholder="https://app.example.com"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Verification Method</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as 'WELL_KNOWN_FILE' | 'DNS_TXT' | 'META_TAG')}
                className="pl-input"
              >
                <option value="WELL_KNOWN_FILE">.well-known file</option>
                <option value="DNS_TXT">DNS TXT record</option>
                <option value="META_TAG">HTML Meta tag</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Max Req/Sec</label>
              <input
                type="number"
                min={1}
                max={10}
                value={rps}
                onChange={(e) => setRps(Number(e.target.value))}
                className="pl-input"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-4">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="pl-input max-w-xs"
              placeholder="Optional label (e.g. Production)"
            />
            <button type="submit" disabled={!projectId} className="pl-btn-primary px-4 py-2 text-xs">
              Register target
            </button>
          </div>
        </form>

        <div className="space-y-4">
          {targets.length === 0 ? (
            <div className="pl-panel p-10 text-center">
              <Globe className="mx-auto h-7 w-7 text-pl-faint" />
              <p className="mt-2 text-sm text-pl-muted">No live targets registered yet.</p>
            </div>
          ) : (
            targets.map((t) => {
              const activeAuth = t.authorizations.find(
                (a) => !a.revokedAt && new Date(a.expiresAt) > new Date(),
              );
              return (
                <div key={t.id} className="pl-panel p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <h3 className="font-heading text-base font-semibold text-pl-text">{t.label}</h3>
                        {t.verificationStatus === 'VERIFIED' ? (
                          <span
                            className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px]"
                            style={{ backgroundColor: 'var(--pl-sev-resolved-bg)', color: 'var(--pl-sev-resolved-fg)' }}
                          >
                            <CheckCircle2 className="h-3 w-3" /> VERIFIED
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px]"
                            style={{ backgroundColor: 'var(--pl-sev-medium-bg)', color: 'var(--pl-sev-medium-fg)' }}
                          >
                            <ShieldAlert className="h-3 w-3" /> {t.verificationStatus}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 font-mono text-xs text-pl-muted">
                        {t.url} · Project: {t.project.name} · Limit: {t.requestsPerSecond} req/s
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => handleVerify(t.id)} className="pl-btn-secondary px-3 py-1.5 text-xs">
                        Verify ownership
                      </button>
                      {t.verificationStatus === 'VERIFIED' && (
                        <button
                          type="button"
                          onClick={() => setAuthTargetId(t.id)}
                          className="pl-btn-primary px-3 py-1.5 text-xs"
                        >
                          Grant DAST authorization
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 rounded border border-pl-border bg-pl-bg p-3 font-mono text-xs text-pl-muted">
                    <span className="text-pl-faint">Verification token ({t.verificationMethod}): </span>
                    <span className="text-pl-text select-all">{t.verificationToken}</span>
                  </div>

                  {activeAuth && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-pl-border bg-pl-subtle px-3 py-2 text-xs">
                      <span>
                        Active Authorization: <strong>{activeAuth.assessmentLevel}</strong> · Expires{' '}
                        {new Date(activeAuth.expiresAt).toLocaleDateString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRevoke(t.id, activeAuth.id)}
                        className="text-red-400 hover:underline"
                      >
                        Revoke
                      </button>
                    </div>
                  )}

                  {authTargetId === t.id && (
                    <form onSubmit={handleGrantAuth} className="mt-4 space-y-3 border-t border-pl-border pt-4">
                      <h4 className="text-xs font-semibold text-pl-text">Authorize Controlled DAST Testing</h4>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs text-pl-muted">Approved Scope Notes</label>
                          <input
                            required
                            minLength={10}
                            value={authScope}
                            onChange={(e) => setAuthScope(e.target.value)}
                            className="pl-input"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-pl-muted">Expires in (days)</label>
                          <input
                            type="number"
                            min={1}
                            max={90}
                            value={authDays}
                            onChange={(e) => setAuthDays(Number(e.target.value))}
                            className="pl-input"
                          />
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button type="submit" className="pl-btn-primary px-3.5 py-1.5 text-xs">
                          Confirm ownership &amp; authorize
                        </button>
                        <button type="button" onClick={() => setAuthTargetId(null)} className="pl-btn-secondary px-3.5 py-1.5 text-xs">
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </DashboardShell>
  );
}

