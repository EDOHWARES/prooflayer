'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, ChevronDown, FileArchive, GitBranch, Globe, RefreshCw, Search, Terminal } from 'lucide-react';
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

interface GitHubInstallationSummary {
  id: string;
  installationId: string;
  accountLogin: string;
  accountType: string;
  accountAvatarUrl: string | null;
  htmlUrl: string | null;
  repositorySelection: string;
  permissions: Record<string, string> | null;
}

interface GitHubStatusResponse {
  configured: boolean;
  requiredEnvVars: string[];
  setupUrl: string;
  installations: GitHubInstallationSummary[];
}

interface GitHubRepoOption {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  htmlUrl: string;
  defaultBranch: string;
  description: string | null;
  owner: string;
}

interface GitHubBranchOption {
  name: string;
  commitSha: string;
  protected: boolean;
}

const GITHUB_CALLBACK_REASONS: Record<string, string> = {
  access_denied: 'GitHub authorization was cancelled.',
  config: 'The GitHub App is not configured on this Prooflayer instance.',
  state: 'The GitHub authorization session expired. Please try connecting again.',
  setup_action: 'Only new or updated GitHub App installations are supported.',
  invalid_installation: 'The GitHub installation could not be verified or was revoked.',
  tenant_conflict: 'This GitHub installation is already connected to another Prooflayer organization.',
  unauthorized: 'Only organization admins or owners can connect a GitHub App.',
  permissions: 'The GitHub App must be read-only: Contents (Read) and Metadata (Read) only.',
  suspended: 'This GitHub App installation is suspended.',
  rate_limited: 'GitHub API rate limit reached. Please try again shortly.',
  github_error: 'GitHub returned an error while completing the connection.',
};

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

  // GitHub App connection & repository/branch selection (enhances the existing GitHub Repo input)
  const [githubStatus, setGithubStatus] = useState<GitHubStatusResponse | null>(null);
  const [githubLoading, setGithubLoading] = useState(false);
  const [githubConnectError, setGithubConnectError] = useState<string | null>(null);
  const [githubNotice, setGithubNotice] = useState<string | null>(null);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [repos, setRepos] = useState<GitHubRepoOption[]>([]);
  const [reposTotalCount, setReposTotalCount] = useState(0);
  const [repoSearch, setRepoSearch] = useState('');
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);
  const [selectedInstallationId, setSelectedInstallationId] = useState<string | undefined>(undefined);
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepoOption | null>(null);
  const [branches, setBranches] = useState<GitHubBranchOption[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<string | null>(null);

  const activeInstallation =
    githubStatus?.installations.find((i) => i.installationId === selectedInstallationId) ??
    githubStatus?.installations[0] ??
    null;

  const filteredRepos = repos.filter(
    (r) => !repoSearch.trim() || r.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase()),
  );

  const loadGithubStatus = async (): Promise<GitHubStatusResponse | null> => {
    setGithubLoading(true);
    setGithubConnectError(null);
    try {
      const status = await apiFetch<GitHubStatusResponse>('/api/github/status');
      setGithubStatus(status);
      if (!status.installations.some((i) => i.installationId === selectedInstallationId)) {
        setSelectedInstallationId(status.installations[0]?.installationId);
      }
      return status;
    } catch (err) {
      setGithubConnectError(err instanceof Error ? err.message : 'Unable to load GitHub connection status');
      return null;
    } finally {
      setGithubLoading(false);
    }
  };

  const loadRepositories = async (installationId: string) => {
    setReposLoading(true);
    setReposError(null);
    try {
      const res = await apiFetch<{
        repositories: GitHubRepoOption[];
        totalCount: number;
        filteredCount: number;
      }>(`/api/github/repositories?installationId=${encodeURIComponent(installationId)}`);
      setRepos(res.repositories);
      setReposTotalCount(res.totalCount);
    } catch (err) {
      const apiErr = err as { status?: number; message?: string; details?: unknown };
      if (apiErr.status === 403 || apiErr.status === 401) {
        setReposError('GitHub connection was revoked or is inaccessible. Reconnect GitHub to continue.');
        setSelectedInstallationId(undefined);
        void loadGithubStatus();
      } else if (apiErr.status === 429) {
        const retry = (apiErr.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
        setReposError(`GitHub API rate limit reached${retry ? ` (retry after ${retry}s)` : ''}.`);
      } else {
        setReposError(apiErr.message ?? 'Unable to load repositories from GitHub.');
      }
    } finally {
      setReposLoading(false);
    }
  };

  const loadBranches = async (installationId: string, repo: GitHubRepoOption) => {
    setBranchesLoading(true);
    setBranchesError(null);
    setSelectedBranch(null);
    try {
      const res = await apiFetch<{ repository: GitHubRepoOption; branches: GitHubBranchOption[] }>(
        `/api/github/repositories/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/branches?installationId=${encodeURIComponent(installationId)}`,
      );
      setBranches(res.branches);
      const defaultBranch = res.branches.find((b) => b.name === res.repository.defaultBranch);
      setSelectedBranch(defaultBranch?.name ?? res.branches[0]?.name ?? null);
    } catch (err) {
      const apiErr = err as { status?: number; message?: string };
      if (apiErr.status === 403 || apiErr.status === 404) {
        setBranchesError('This repository is not accessible to the connected GitHub installation.');
      } else {
        setBranchesError(apiErr.message ?? 'Unable to load branches from GitHub.');
      }
    } finally {
      setBranchesLoading(false);
    }
  };

  useEffect(() => {
    const connected = searchParams.get('github');
    const reason = searchParams.get('reason');
    if (connected === 'connected') {
      setGithubNotice('GitHub App connected. Select a repository and branch, or enter a URL manually.');
      setBrowseOpen(true);
    } else if (connected === 'error') {
      setGithubConnectError(GITHUB_CALLBACK_REASONS[reason ?? ''] ?? 'GitHub connection failed.');
    }
    void loadGithubStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (browseOpen && activeInstallation) {
      void loadRepositories(activeInstallation.installationId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browseOpen, activeInstallation?.installationId]);

  const handleConnectGithub = async () => {
    setGithubConnectError(null);
    setGithubNotice(null);
    try {
      const { url } = await apiFetch<{ url: string }>('/api/github/install-url');
      window.location.assign(url);
    } catch (err) {
      setGithubConnectError(err instanceof Error ? err.message : 'Unable to start GitHub authorization.');
    }
  };

  const handleDisconnectGithub = async () => {
    if (!activeInstallation) return;
    setGithubConnectError(null);
    try {
      await apiFetch(`/api/github/installations/${encodeURIComponent(activeInstallation.installationId)}`, {
        method: 'DELETE',
      });
      setSelectedInstallationId(undefined);
      setSelectedRepo(null);
      setBrowseOpen(false);
      setGithubNotice(null);
      await loadGithubStatus();
    } catch (err) {
      setGithubConnectError(err instanceof Error ? err.message : 'Unable to disconnect GitHub.');
    }
  };

  const handleConfirmRepo = () => {
    if (!selectedRepo || !selectedBranch || !activeInstallation) return;
    setRepoUrl(selectedRepo.htmlUrl);
    setBranch(selectedBranch);
    setSelectedInstallationId(activeInstallation.installationId);
    setBrowseOpen(false);
    setError(null);
  };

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
          installationId: tab === 'GITHUB' ? selectedInstallationId : undefined,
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

          {/* GitHub App authorization & repository/branch selection */}
          <div className="rounded border border-pl-border bg-pl-bg p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-pl-text">GitHub Account</p>
                <p className="mt-0.5 text-[11px] text-pl-muted">
                  Connect a read-only GitHub App to browse repositories and scan private code. Manual URL entry works
                  without connecting.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {githubLoading && <span className="text-[11px] text-pl-muted">Checking connection...</span>}
                {activeInstallation ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded border border-pl-border px-2.5 py-1.5 text-xs text-pl-text">
                      <Check className="h-3.5 w-3.5" style={{ color: 'var(--pl-accent-link)' }} />
                      @{activeInstallation.accountLogin}
                      <span className="font-mono text-[10px] text-pl-faint">
                        ({activeInstallation.repositorySelection.toLowerCase()})
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setBrowseOpen((open) => !open)}
                      className="rounded border border-pl-border px-3 py-1.5 text-xs text-pl-text hover:border-[var(--pl-accent)]"
                    >
                      {browseOpen ? 'Hide repositories' : 'Browse repositories'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDisconnectGithub}
                      className="rounded border border-pl-border px-3 py-1.5 text-xs text-pl-muted hover:text-pl-text"
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleConnectGithub}
                    disabled={!githubStatus?.configured}
                    title={!githubStatus?.configured ? 'Configure the GitHub App on the API first' : undefined}
                    className="rounded border px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
                    style={{ borderColor: 'var(--pl-accent)', color: 'var(--pl-accent-link)' }}
                  >
                    Connect GitHub
                  </button>
                )}
              </div>
            </div>

            {githubStatus && !githubStatus.configured && (
              <p className="mt-3 text-[11px] text-pl-muted">
                GitHub App authorization is not configured on this server. Set{' '}
                <span className="font-mono text-pl-text">{githubStatus.requiredEnvVars.join(', ')}</span> in the API
                environment to enable one-click installation; public repository URLs below still work.
              </p>
            )}

            {(githubNotice || githubConnectError) && (
              <p
                className={`mt-3 text-[11px] ${githubConnectError ? 'text-red-400' : ''}`}
                style={githubConnectError ? undefined : { color: 'var(--pl-accent-link)' }}
                role={githubConnectError ? 'alert' : 'status'}
              >
                {githubConnectError ?? githubNotice}
              </p>
            )}

            {browseOpen && activeInstallation && (
              <div className="mt-4 space-y-3 border-t border-pl-border pt-4">
                {githubStatus && githubStatus.installations.length > 1 && (
                  <div>
                    <label htmlFor="gh-installation" className="mb-1 block text-[11px] text-pl-muted">
                      Connected installation
                    </label>
                    <select
                      id="gh-installation"
                      value={activeInstallation.installationId}
                      onChange={(e) => {
                        setSelectedInstallationId(e.target.value);
                        setSelectedRepo(null);
                        setSelectedBranch(null);
                      }}
                      className="pl-input max-w-sm text-xs"
                    >
                      {githubStatus.installations.map((i) => (
                        <option key={i.installationId} value={i.installationId}>
                          @{i.accountLogin} ({i.accountType})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-pl-faint" />
                  <input
                    type="search"
                    value={repoSearch}
                    onChange={(e) => setRepoSearch(e.target.value)}
                    className="pl-input pl-9 text-xs"
                    placeholder="Search accessible repositories..."
                    aria-label="Search accessible repositories"
                  />
                </div>

                {reposError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-500/40 p-3 text-[11px] text-red-400">
                    <span>{reposError}</span>
                    <button
                      type="button"
                      onClick={() => void loadRepositories(activeInstallation.installationId)}
                      className="inline-flex items-center gap-1 underline"
                    >
                      <RefreshCw className="h-3 w-3" /> Retry
                    </button>
                  </div>
                )}

                {reposLoading ? (
                  <p className="text-[11px] text-pl-muted">Loading repositories from GitHub...</p>
                ) : !reposError ? (
                  filteredRepos.length === 0 ? (
                    <p className="text-[11px] text-pl-muted">
                      {reposTotalCount === 0
                        ? 'No repositories are visible to this GitHub App installation. Check selected repositories in GitHub App settings.'
                        : 'No repositories match your search.'}
                    </p>
                  ) : (
                    <div className="max-h-56 space-y-1.5 overflow-y-auto rounded border border-pl-border p-2">
                      {filteredRepos.map((repo) => {
                        const active = selectedRepo?.id === repo.id;
                        return (
                          <button
                            key={repo.id}
                            type="button"
                            onClick={() => {
                              setSelectedRepo(repo);
                              void loadBranches(activeInstallation.installationId, repo);
                            }}
                            className="flex w-full items-center justify-between gap-3 rounded px-2.5 py-2 text-left text-xs hover:bg-[var(--pl-accent-subtle)]"
                            style={active ? { backgroundColor: 'var(--pl-accent-subtle)' } : undefined}
                          >
                            <span className="min-w-0 truncate text-pl-text">
                              {repo.fullName}
                              {repo.description && (
                                <span className="ml-2 text-pl-faint">— {repo.description}</span>
                              )}
                            </span>
                            <span className="flex shrink-0 items-center gap-2 font-mono text-[10px] text-pl-faint">
                              <span>{repo.private ? 'PRIVATE' : 'PUBLIC'}</span>
                              <span>{repo.defaultBranch}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )
                ) : null}

                {selectedRepo && (
                  <div className="rounded border border-pl-border bg-pl-panel p-3">
                    <p className="text-xs font-medium text-pl-text">
                      Branch for <span className="font-mono">{selectedRepo.fullName}</span>
                    </p>
                    {branchesLoading ? (
                      <p className="mt-2 text-[11px] text-pl-muted">Loading branches...</p>
                    ) : branchesError ? (
                      <p className="mt-2 text-[11px] text-red-400">{branchesError}</p>
                    ) : branches.length === 0 ? (
                      <p className="mt-2 text-[11px] text-pl-muted">No branches found in this repository.</p>
                    ) : (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <select
                          value={selectedBranch ?? ''}
                          onChange={(e) => setSelectedBranch(e.target.value)}
                          className="pl-input max-w-xs text-xs"
                          aria-label="Select branch"
                        >
                          {branches.map((b) => (
                            <option key={b.name} value={b.name}>
                              {b.name} ({b.commitSha.slice(0, 7)})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={handleConfirmRepo}
                          disabled={!selectedBranch}
                          className="inline-flex items-center gap-1 rounded px-3 py-2 text-xs font-medium disabled:opacity-50"
                          style={{ backgroundColor: 'var(--pl-accent)', color: '#101418' }}
                        >
                          <Check className="h-3.5 w-3.5" /> Use selected repository
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {selectedRepo && !browseOpen && selectedInstallationId && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-pl-border px-3 py-2 text-[11px] text-pl-text">
                <span>
                  Connected selection: <span className="font-mono">{selectedRepo.fullName}</span> @{' '}
                  <span className="font-mono">{selectedBranch}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setBrowseOpen(true)}
                  className="inline-flex items-center gap-1 underline"
                  style={{ color: 'var(--pl-accent-link)' }}
                >
                  <ChevronDown className="h-3 w-3" /> Change repository
                </button>
              </div>
            )}
          </div>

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
                onChange={(e) => {
                  setRepoUrl(e.target.value);
                  if (selectedRepo && e.target.value.trim() !== selectedRepo.htmlUrl) {
                    setSelectedInstallationId(undefined);
                    setSelectedRepo(null);
                    setSelectedBranch(null);
                  }
                }}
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
                onChange={(e) => {
                  setBranch(e.target.value);
                  if (selectedRepo && e.target.value !== selectedBranch) setSelectedBranch(null);
                }}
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

