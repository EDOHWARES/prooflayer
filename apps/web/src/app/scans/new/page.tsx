'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileArchive, GitBranch, Globe, Terminal } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { API_BASE_URL, apiFetch, getStoredToken } from '@/lib/api';

type TabKind = 'GITHUB' | 'ZIP_UPLOAD' | 'LIVE_URL' | 'CLI';

interface ProjectOption {
  id: string;
  name: string;
  repositoryUrl: string | null;
  defaultBranch: string;
}

interface LiveTargetOption {
  id: string;
  projectId: string;
  label: string;
  url: string;
  verificationStatus: string;
  authorizations: Array<{ id: string; assessmentLevel: string; expiresAt: string; revokedAt: string | null }>;
}

function NewScanContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialProjectId = searchParams.get('projectId') ?? '';

  const [tab, setTab] = useState<TabKind>('GITHUB');
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [targets, setTargets] = useState<LiveTargetOption[]>([]);

  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [selectedTargetId, setSelectedTargetId] = useState('');
  const [liveLevel, setLiveLevel] = useState<'LIVE_PASSIVE' | 'LIVE_CONTROLLED_DAST'>('LIVE_PASSIVE');
  const [enableAi, setEnableAi] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ projects: ProjectOption[] }>('/api/projects').then((res) => {
      setProjects(res.projects);
      if (!projectId && res.projects[0]) {
        setProjectId(res.projects[0].id);
        setRepoUrl(res.projects[0].repositoryUrl ?? '');
        setBranch(res.projects[0].defaultBranch ?? 'main');
      }
    });
    apiFetch<{ targets: LiveTargetOption[] }>('/api/live-targets').then((res) => {
      setTargets(res.targets);
    });
  }, []);

  useEffect(() => {
    const match = projects.find((p) => p.id === projectId);
    if (match) {
      if (match.repositoryUrl) setRepoUrl(match.repositoryUrl);
      setBranch(match.defaultBranch || 'main');
    }
    const matchingTarget = targets.find((t) => t.projectId === projectId);
    if (matchingTarget) setSelectedTargetId(matchingTarget.id);
  }, [projectId, projects, targets]);

  const handleSourceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!projectId) {
      setError('Select or create a project first.');
      return;
    }

    setSubmitting(true);
    try {
      let artifactKey: string | undefined;
      if (tab === 'ZIP_UPLOAD') {
        if (!zipFile) throw new Error('Select a .zip archive to upload.');
        const form = new FormData();
        form.append('file', zipFile);
        const token = getStoredToken();
        const uploadRes = await fetch(`${API_BASE_URL}/api/uploads/zip`, {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          credentials: 'include',
          body: form,
        });
        if (!uploadRes.ok) {
          const errText = await uploadRes.text();
          throw new Error(`ZIP upload failed: ${errText}`);
        }
        const uploaded = (await uploadRes.json()) as { artifactKey: string };
        artifactKey = uploaded.artifactKey;
      }

      const res = await apiFetch<{ scan: { id: string } }>('/api/scans/source', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          sourceType: tab === 'ZIP_UPLOAD' ? 'ZIP_UPLOAD' : 'GITHUB',
          repositoryUrl: tab === 'GITHUB' ? repoUrl : undefined,
          branch: tab === 'GITHUB' ? branch : undefined,
          artifactKey,
          enableAiEnrichment: enableAi,
        }),
      });
      router.push(`/scans/${res.scan.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start scan');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!projectId || !selectedTargetId) {
      setError('Select a project and a registered live target.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ scan: { id: string } }>('/api/scans/live', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          targetId: selectedTargetId,
          assessmentType: liveLevel,
          enableAiEnrichment: enableAi,
        }),
      });
      router.push(`/scans/${res.scan.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start live assessment');
    } finally {
      setSubmitting(false);
    }
  };

  const projectTargets = targets.filter((t) => !projectId || t.projectId === projectId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-pl-text">New Security Assessment</h1>
        <p className="mt-1 text-sm text-pl-muted">
          Choose between static source-code analysis (GitHub, ZIP, CLI) or authorized live application assessment.
        </p>
      </div>

      {/* Project Selector */}
      <div className="pl-panel flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
        <div className="flex-1">
          <label htmlFor="scan-project" className="mb-1.5 block text-xs font-medium text-pl-muted">
            Target Project
          </label>
          {projects.length === 0 ? (
            <p className="text-sm text-pl-muted">
              No projects found.{' '}
              <Link href="/projects" className="underline" style={{ color: 'var(--pl-accent-link)' }}>
                Create a project first
              </Link>
              .
            </p>
          ) : (
            <select
              id="scan-project"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="pl-input max-w-md"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-pl-muted">
          <input
            type="checkbox"
            checked={enableAi}
            onChange={(e) => setEnableAi(e.target.checked)}
            className="h-4 w-4 accent-[#D8F36A]"
          />
          Enable AI remediation enrichment (uses deterministic fallback if LLM key unset)
        </label>
      </div>

      {/* 4 Input Method Tabs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" role="tablist">
        {[
          { id: 'GITHUB' as TabKind, label: 'GitHub Repo', sub: 'Source Code', icon: GitBranch },
          { id: 'ZIP_UPLOAD' as TabKind, label: 'ZIP Upload', sub: 'Source Code', icon: FileArchive },
          { id: 'LIVE_URL' as TabKind, label: 'Live App URL', sub: 'External / DAST', icon: Globe },
          { id: 'CLI' as TabKind, label: 'Official CLI', sub: 'Local Packaging', icon: Terminal },
        ].map((item) => {
          const active = tab === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTab(item.id);
                setError(null);
              }}
              className="pl-panel flex items-start gap-3 p-4 text-left transition-colors"
              style={active ? { borderColor: 'var(--pl-accent)', backgroundColor: 'var(--pl-accent-subtle)' } : undefined}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0" style={active ? { color: 'var(--pl-accent-link)' } : undefined} />
              <div>
                <p className="text-sm font-medium text-pl-text">{item.label}</p>
                <p className="font-mono text-[11px] text-pl-faint">{item.sub}</p>
              </div>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="pl-panel border-red-500/40 p-4 text-xs text-red-400" role="alert">
          {error}
        </div>
      )}

      {tab === 'GITHUB' && (
        <form onSubmit={handleSourceSubmit} className="pl-panel space-y-4 p-6">
          <h2 className="font-heading text-base font-semibold text-pl-text">Source-Code Scan via GitHub</h2>
          <p className="text-xs text-pl-muted">
            Clones the target branch into an isolated worker workspace, records the exact commit SHA, and runs static
            security, secret, dependency, and configuration analyzers without executing repository scripts.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="gh-url" className="mb-1.5 block text-xs font-medium text-pl-muted">
                Repository HTTPS URL
              </label>
              <input
                id="gh-url"
                type="url"
                required
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                className="pl-input"
                placeholder="https://github.com/owner/repository"
              />
            </div>
            <div>
              <label htmlFor="gh-branch" className="mb-1.5 block text-xs font-medium text-pl-muted">
                Branch
              </label>
              <input
                id="gh-branch"
                required
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="pl-input"
                placeholder="main"
              />
            </div>
          </div>
          <button type="submit" disabled={submitting} className="pl-btn-primary px-5 py-2.5 text-sm">
            {submitting ? 'Scheduling scan...' : 'Start GitHub scan'}
          </button>
        </form>
      )}

      {tab === 'ZIP_UPLOAD' && (
        <form onSubmit={handleSourceSubmit} className="pl-panel space-y-4 p-6">
          <h2 className="font-heading text-base font-semibold text-pl-text">Source-Code Scan via ZIP Archive</h2>
          <p className="text-xs text-pl-muted">
            Archives are verified for ZIP magic bytes, compressed/uncompressed size limits, path traversal, and symlinks
            before entering isolated cloud storage and worker inspection.
          </p>
          <div>
            <label htmlFor="zip-input" className="mb-1.5 block text-xs font-medium text-pl-muted">
              Select Application Archive (.zip, max 50MB)
            </label>
            <input
              id="zip-input"
              type="file"
              accept=".zip,application/zip"
              required
              onChange={(e) => setZipFile(e.target.files?.[0] ?? null)}
              className="pl-input"
            />
          </div>
          <button type="submit" disabled={submitting} className="pl-btn-primary px-5 py-2.5 text-sm">
            {submitting ? 'Uploading & queuing...' : 'Upload ZIP & start scan'}
          </button>
        </form>
      )}

      {tab === 'LIVE_URL' && (
        <form onSubmit={handleLiveSubmit} className="pl-panel space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-base font-semibold text-pl-text">Live Application Assessment</h2>
            <Link href="/live-targets" className="text-xs hover:underline" style={{ color: 'var(--pl-accent-link)' }}>
              Register &amp; verify targets →
            </Link>
          </div>
          <p className="text-xs text-pl-muted">
            Live assessments are distinct from source-code scans. Passive external checks inspect TLS, headers, cookies,
            and exposed endpoints; controlled active DAST requires verified domain ownership and an active Authorization Record.
          </p>
          {projectTargets.length === 0 ? (
            <div className="rounded border border-pl-border bg-pl-bg p-4 text-xs text-pl-muted">
              No live targets registered for this project yet.{' '}
              <Link href="/live-targets" className="underline" style={{ color: 'var(--pl-accent-link)' }}>
                Register a target in Live Targets
              </Link>
              .
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-pl-muted">Registered Target</label>
                <select
                  value={selectedTargetId}
                  onChange={(e) => setSelectedTargetId(e.target.value)}
                  className="pl-input"
                >
                  {projectTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.url}) — {t.verificationStatus}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-pl-muted">Assessment Level</label>
                <select
                  value={liveLevel}
                  onChange={(e) => setLiveLevel(e.target.value as 'LIVE_PASSIVE' | 'LIVE_CONTROLLED_DAST')}
                  className="pl-input"
                >
                  <option value="LIVE_PASSIVE">Level 1: Passive External Assessment</option>
                  <option value="LIVE_CONTROLLED_DAST">Level 2: Authorized Controlled DAST (OWASP ZAP)</option>
                </select>
              </div>
            </div>
          )}
          <button
            type="submit"
            disabled={submitting || projectTargets.length === 0}
            className="pl-btn-primary px-5 py-2.5 text-sm"
          >
            {submitting ? 'Queuing assessment...' : 'Run live assessment'}
          </button>
        </form>
      )}

      {tab === 'CLI' && (
        <div className="pl-panel space-y-4 p-6">
          <h2 className="font-heading text-base font-semibold text-pl-text">Submit via Official Prooflayer CLI</h2>
          <p className="text-xs text-pl-muted">
            The Prooflayer CLI packages your repository locally while automatically excluding `.env`, private keys,
            credentials, `.git`, and `node_modules` before uploading to the cloud worker.
          </p>
          <pre className="overflow-x-auto rounded border border-pl-border bg-pl-bg p-4 font-mono text-xs text-pl-text">
{`# 1. Authenticate using an API key from Settings -> API Keys
prooflayer login --api-url ${API_BASE_URL} --api-key <YOUR_API_KEY>

# 2. Bind this project
prooflayer init --project ${projectId || '<PROJECT_ID>'}

# 3. Package safely, scan in cloud, and wait for findings
prooflayer scan --wait`}
          </pre>
        </div>
      )}
    </div>
  );
}

export default function NewScanPage() {
  return (
    <DashboardShell>
      <Suspense fallback={<div className="pl-panel h-64 animate-pulse" />}>
        <NewScanContent />
      </Suspense>
    </DashboardShell>
  );
}

