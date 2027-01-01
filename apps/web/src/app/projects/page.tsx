'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { FolderGit2, Plus, Trash2 } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { ScanStatusBadge } from '@/components/ui/Badges';
import { DetectedStack, DetectedStackPanel } from '@/components/ui/DetectedStackPanel';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { apiFetch } from '@/lib/api';

interface ProjectItem {
  id: string;
  name: string;
  description: string | null;
  repositoryUrl: string | null;
  liveUrl: string | null;
  defaultBranch: string;
  retentionDays: number;
  isDemo: boolean;
  detectedStack: DetectedStack | null;
  _count: { scans: number; securityIssues: number };
  scans: Array<{ id: string; status: string; postureScore: number | null; postureGrade: string | null }>;
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [liveUrl, setLiveUrl] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadProjects = async () => {
    try {
      const res = await apiFetch<{ projects: ProjectItem[] }>('/api/projects');
      setProjects(res.projects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProjects();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      await apiFetch('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description: description || undefined,
          repositoryUrl: repositoryUrl || undefined,
          liveUrl: liveUrl || undefined,
        }),
      });
      setName('');
      setDescription('');
      setRepositoryUrl('');
      setLiveUrl('');
      setCreateOpen(false);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/projects/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete project');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="font-heading text-2xl font-semibold text-pl-text">Projects</h1>
            <p className="mt-1 text-sm text-pl-muted">
              Manage repositories, ZIP targets, and live applications under security monitoring.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreateOpen((v) => !v)}
            className="pl-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            New project
          </button>
        </div>

        {error && (
          <div className="pl-panel border-red-500/40 p-3.5 text-xs text-red-400" role="alert">
            {error}
          </div>
        )}

        {createOpen && (
          <form onSubmit={handleCreate} className="pl-panel space-y-4 p-6">
            <h2 className="font-heading text-base font-semibold text-pl-text">Create Security Project</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="proj-name" className="mb-1.5 block text-xs font-medium text-pl-muted">
                  Project Name *
                </label>
                <input
                  id="proj-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="pl-input"
                  placeholder="Checkout API"
                />
              </div>
              <div>
                <label htmlFor="proj-repo" className="mb-1.5 block text-xs font-medium text-pl-muted">
                  GitHub Repository URL (Optional)
                </label>
                <input
                  id="proj-repo"
                  type="url"
                  value={repositoryUrl}
                  onChange={(e) => setRepositoryUrl(e.target.value)}
                  className="pl-input"
                  placeholder="https://github.com/org/repo"
                />
              </div>
              <div>
                <label htmlFor="proj-live" className="mb-1.5 block text-xs font-medium text-pl-muted">
                  Live Application URL (Optional)
                </label>
                <input
                  id="proj-live"
                  type="url"
                  value={liveUrl}
                  onChange={(e) => setLiveUrl(e.target.value)}
                  className="pl-input"
                  placeholder="https://staging.example.com"
                />
              </div>
              <div>
                <label htmlFor="proj-desc" className="mb-1.5 block text-xs font-medium text-pl-muted">
                  Description
                </label>
                <input
                  id="proj-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="pl-input"
                  placeholder="Customer-facing Next.js & Express service"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setCreateOpen(false)} className="pl-btn-secondary px-4 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={creating} className="pl-btn-primary px-4 py-2 text-xs">
                {creating ? 'Creating...' : 'Create project'}
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="pl-panel h-40 animate-pulse" />
        ) : projects.length === 0 ? (
          <div className="pl-panel p-12 text-center">
            <FolderGit2 className="mx-auto h-7 w-7 text-pl-faint" />
            <h2 className="mt-3 font-heading text-base font-semibold text-pl-text">No projects yet</h2>
            <p className="mt-1 text-sm text-pl-muted">Create a project to begin source-code or live assessments.</p>
          </div>
        ) : (
          <div className="pl-panel overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-pl-border bg-pl-subtle text-xs uppercase tracking-wider text-pl-faint">
                <tr>
                  <th className="px-5 py-3">Project</th>
                  <th className="px-5 py-3">Source / Target</th>
                  <th className="px-5 py-3">Scans</th>
                  <th className="px-5 py-3">Open Issues</th>
                  <th className="px-5 py-3">Latest Posture</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pl-border">
                {projects.map((p) => {
                  const latest = p.scans[0];
                  return (
                    <tr key={p.id} className="hover:bg-pl-subtle/40">
                      <td className="px-5 py-3.5">
                        <Link href={`/projects/${p.id}`} className="font-medium text-pl-text hover:underline">
                          {p.name}
                        </Link>
                        {p.isDemo && (
                          <span className="ml-2 rounded border border-pl-border bg-pl-subtle px-1.5 py-0.5 font-mono text-[10px] text-pl-muted">
                            DEMO
                          </span>
                        )}
                        {p.description && <p className="mt-0.5 max-w-xs truncate text-xs text-pl-faint">{p.description}</p>}
                        <DetectedStackPanel stack={p.detectedStack} compact />
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-pl-muted">
                        {p.repositoryUrl || p.liveUrl || 'ZIP / CLI upload'}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-pl-text">{p._count.scans}</td>
                      <td className="px-5 py-3.5 font-mono text-xs text-pl-text">{p._count.securityIssues}</td>
                      <td className="px-5 py-3.5">
                        {latest ? (
                          <div className="flex items-center gap-2">
                            <ScanStatusBadge status={latest.status} />
                            {latest.postureScore !== null && (
                              <span className="font-mono text-xs text-pl-muted">{latest.postureScore}/100</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-pl-faint">Not scanned</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link href={`/scans/new?projectId=${p.id}`} className="pl-btn-secondary px-2.5 py-1 text-xs">
                            Scan
                          </Link>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(p)}
                            aria-label={`Delete ${p.name}`}
                            className="rounded p-1.5 text-pl-faint hover:bg-pl-subtle hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete project "${deleteTarget?.name ?? ''}"?`}
        description="This permanently deletes the project, scan history, finding occurrences, and remediation checklist."
        confirmLabel="Delete project"
        destructive
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </DashboardShell>
  );
}

