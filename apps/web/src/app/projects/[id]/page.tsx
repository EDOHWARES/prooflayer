'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Plus } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { ScanStatusBadge } from '@/components/ui/Badges';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { apiFetch } from '@/lib/api';

interface ProjectDetail {
  id: string;
  name: string;
  description: string | null;
  repositoryUrl: string | null;
  defaultBranch: string;
  liveUrl: string | null;
  retentionDays: number;
  detectedStack: { languages?: string[]; frameworks?: string[]; packageManagers?: string[]; infrastructure?: string[] } | null;
  scans: Array<{
    id: string;
    status: string;
    sourceType: string;
    assessmentType: string;
    postureScore: number | null;
    postureGrade: string | null;
    commitSha: string | null;
    createdAt: string;
  }>;
  _count: { securityIssues: number; scans: number };
}

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [retentionDays, setRetentionDays] = useState(30);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    apiFetch<{ project: ProjectDetail }>(`/api/projects/${params.id}`)
      .then((res) => {
        setProject(res.project);
        setName(res.project.name);
        setDescription(res.project.description ?? '');
        setRepositoryUrl(res.project.repositoryUrl ?? '');
        setDefaultBranch(res.project.defaultBranch);
        setRetentionDays(res.project.retentionDays);
      })
      .finally(() => setLoading(false));
  }, [params.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await apiFetch<{ project: ProjectDetail }>(`/api/projects/${params.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          description,
          repositoryUrl: repositoryUrl || '',
          defaultBranch,
          retentionDays,
        }),
      });
      setProject((prev) => (prev ? { ...prev, ...res.project } : prev));
      setMessage('Project settings saved.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    await apiFetch(`/api/projects/${params.id}`, { method: 'DELETE' });
    router.push('/projects');
  };

  return (
    <DashboardShell>
      {loading ? (
        <div className="pl-panel h-48 animate-pulse" />
      ) : !project ? (
        <div className="pl-panel p-8 text-sm text-pl-muted">Project not found.</div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <Link href="/projects" className="inline-flex items-center gap-1.5 text-xs text-pl-muted hover:text-pl-text">
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to projects
              </Link>
              <h1 className="mt-2 font-heading text-2xl font-semibold text-pl-text">{project.name}</h1>
            </div>
            <div className="flex items-center gap-3">
              <Link href={`/findings?projectId=${project.id}`} className="pl-btn-secondary px-3.5 py-2 text-xs">
                Findings ({project._count.securityIssues})
              </Link>
              <Link
                href={`/scans/new?projectId=${project.id}`}
                className="pl-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                New scan
              </Link>
            </div>
          </div>

          {project.detectedStack && (
            <div className="pl-panel flex flex-wrap items-center gap-2 p-4">
              <span className="mr-2 font-mono text-xs text-pl-faint">Detected Stack:</span>
              {[
                ...(project.detectedStack.languages ?? []),
                ...(project.detectedStack.frameworks ?? []),
                ...(project.detectedStack.packageManagers ?? []),
                ...(project.detectedStack.infrastructure ?? []),
              ].map((tag) => (
                <span key={tag} className="rounded border border-pl-border bg-pl-subtle px-2 py-0.5 font-mono text-xs text-pl-text">
                  {tag}
                </span>
              ))}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            <form onSubmit={handleSave} className="pl-panel space-y-4 p-6 lg:col-span-5">
              <h2 className="font-heading text-sm font-semibold text-pl-text">Configuration</h2>
              {message && <p className="text-xs text-pl-muted">{message}</p>}
              <div>
                <label className="mb-1 block text-xs text-pl-muted">Name</label>
                <input className="pl-input" value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div>
                <label className="mb-1 block text-xs text-pl-muted">GitHub URL</label>
                <input className="pl-input" value={repositoryUrl} onChange={(e) => setRepositoryUrl(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-pl-muted">Default Branch</label>
                  <input className="pl-input" value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-pl-muted">Retention (days)</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    className="pl-input"
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Number(e.target.value))}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs text-pl-muted">Description</label>
                <input className="pl-input" value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="text-xs text-red-400 hover:underline"
                >
                  Delete project
                </button>
                <button type="submit" disabled={saving} className="pl-btn-primary px-4 py-2 text-xs">
                  {saving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>

            <div className="pl-panel lg:col-span-7">
              <div className="border-b border-pl-border px-5 py-3.5">
                <h2 className="font-heading text-sm font-semibold text-pl-text">Scan History</h2>
              </div>
              {project.scans.length === 0 ? (
                <div className="p-8 text-center text-sm text-pl-muted">No scans recorded for this project yet.</div>
              ) : (
                <div className="divide-y divide-pl-border">
                  {project.scans.map((s) => (
                    <Link
                      key={s.id}
                      href={`/scans/${s.id}`}
                      className="flex items-center justify-between px-5 py-3.5 hover:bg-pl-subtle/50"
                    >
                      <div>
                        <p className="font-mono text-xs text-pl-text">
                          {s.sourceType} · {s.assessmentType}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-pl-faint">
                          {new Date(s.createdAt).toLocaleString()}
                          {s.commitSha ? ` · ${s.commitSha.slice(0, 8)}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {s.postureScore !== null && (
                          <span className="font-mono text-xs text-pl-muted">
                            {s.postureScore}/100 ({s.postureGrade})
                          </span>
                        )}
                        <ScanStatusBadge status={s.status} />
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>

          <ConfirmDialog
            open={confirmDelete}
            title="Delete this project?"
            description="All scan records, findings, and remediation tasks for this project will be permanently removed."
            confirmLabel="Delete project"
            destructive
            onCancel={() => setConfirmDelete(false)}
            onConfirm={handleDelete}
          />
        </div>
      )}
    </DashboardShell>
  );
}

