'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Circle } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { SeverityBadge } from '@/components/ui/Badges';
import { apiFetch } from '@/lib/api';

interface ProjectOpt {
  id: string;
  name: string;
}

interface ChecklistRow {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  priorityRank: number;
  issue: {
    id: string;
    title: string;
    severity: string;
    status: string;
    filePath: string | null;
    url: string | null;
  } | null;
}

export default function RemediationWorkspacePage() {
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [projectId, setProjectId] = useState('');
  const [items, setItems] = useState<ChecklistRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ projects: ProjectOpt[] }>('/api/projects')
      .then((res) => {
        setProjects(res.projects);
        if (res.projects[0]) setProjectId(res.projects[0].id);
        else setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!projectId) return;
    setLoading(true);
    apiFetch<{ items: ChecklistRow[] }>(`/api/projects/${projectId}/checklist`)
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  }, [projectId]);

  const toggleItem = async (item: ChecklistRow) => {
    const next = !item.completed;
    setItems((prev) => prev.map((r) => (r.id === item.id ? { ...r, completed: next } : r)));
    await apiFetch(`/api/projects/${projectId}/checklist/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ completed: next }),
    });
  };

  const completedCount = items.filter((i) => i.completed).length;
  const pct = items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="font-heading text-2xl font-semibold text-pl-text">Remediation Workspace</h1>
            <p className="mt-1 text-sm text-pl-muted">
              Prioritized developer action checklist ordered by risk severity.
            </p>
          </div>
          {projects.length > 0 && (
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="pl-input max-w-xs"
              aria-label="Select project checklist"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="pl-panel p-5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-pl-text">
              Checklist Progress: {completedCount} / {items.length} tasks completed
            </span>
            <span className="font-mono text-pl-muted">{pct}%</span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-pl-subtle">
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${pct}%`, backgroundColor: 'var(--pl-accent)' }}
            />
          </div>
        </div>

        {loading ? (
          <div className="pl-panel h-48 animate-pulse" />
        ) : items.length === 0 ? (
          <div className="pl-panel p-10 text-center text-sm text-pl-muted">
            No remediation tasks generated for this project yet. Run a scan to build a prioritized remediation checklist.
          </div>
        ) : (
          <div className="pl-panel divide-y divide-pl-border">
            {items.map((item) => (
              <div key={item.id} className="flex items-start gap-4 p-5">
                <button
                  type="button"
                  onClick={() => toggleItem(item)}
                  aria-label={`Toggle ${item.title}`}
                  className="mt-0.5 shrink-0 text-pl-muted hover:text-pl-text"
                >
                  {item.completed ? (
                    <CheckCircle2 className="h-5 w-5" style={{ color: 'var(--pl-sev-resolved-fg)' }} />
                  ) : (
                    <Circle className="h-5 w-5" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <p className={`text-sm font-medium ${item.completed ? 'line-through text-pl-faint' : 'text-pl-text'}`}>
                      {item.title}
                    </p>
                    {item.issue && <SeverityBadge severity={item.issue.severity} />}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-pl-muted">{item.description}</p>
                  {item.issue && (
                    <div className="mt-2 flex items-center gap-3 font-mono text-[11px] text-pl-faint">
                      <span>{item.issue.filePath ?? item.issue.url ?? 'global'}</span>
                      <Link
                        href={`/findings/${item.issue.id}`}
                        className="hover:underline"
                        style={{ color: 'var(--pl-accent-link)' }}
                      >
                        Inspect finding →
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </DashboardShell>
  );
}

