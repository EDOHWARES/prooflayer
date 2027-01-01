'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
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
  configureUrl: string | null;
  repositorySelection: string;
  permissions: Record<string, string> | null;
  connectedAt: string;
}

interface GitHubStatusResponse {
  configured: boolean;
  requiredEnvVars: string[];
  setupUrl: string;
  webhookConfigured: boolean;
  reconciliationWarning: string | null;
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
  ownerType: string;
  ownerAvatarUrl: string | null;
  installationId: string | null;
  installationIds: string[];
  installationAccount: string | null;
  installationAccountType: string | null;
  configureUrl: string | null;
}

interface GitHubBranchOption {
  name: string;
  commitSha: string;
  protected: boolean;
}

interface GitHubRepoError {
  installationId?: string | null;
  accountLogin?: string | null;
  accountType?: string | null;
  configureUrl?: string | null;
  reason: string;
  message: string;
  retryAfterSeconds?: number;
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
  const [installFilter, setInstallFilter] = useState('');
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);
  const [repoErrors, setRepoErrors] = useState<GitHubRepoError[]>([]);
  const [hasMoreRepos, setHasMoreRepos] = useState(false);
  const [reposTruncated, setReposTruncated] = useState(false);
  const [pinnedInstallationId, setPinnedInstallationId] = useState<string | undefined>(undefined);
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepoOption | null>(null);
  const [branches, setBranches] = useState<GitHubBranchOption[]>([]);
  const [branchSearch, setBranchSearch] = useState('');
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<string | null>(null);

  const installations = githubStatus?.installations ?? [];

  const loadGithubStatus = async (): Promise<GitHubStatusResponse | null> => {
    setGithubLoading(true);
    setGithubConnectError(null);
    try {
      const status = await apiFetch<GitHubStatusResponse>('/api/github/status');
      setGithubStatus(status);
      if (status.installations.length === 0) setInstallFilter('');
      else if (installFilter && !status.installations.some((i) => i.installationId === installFilter)) {
        setInstallFilter('');
      }
      return status;
    } catch (err) {
      setGithubConnectError(err instanceof Error ? err.message : 'Unable to load GitHub connection status');
      return null;
    } finally {
      setGithubLoading(false);
    }
  };

  const loadRepositories = async (options: {
    page?: number;
    q?: string;
    installationId?: string;
    refresh?: boolean;
  } = {}) => {
    const page = options.page ?? 1;
    setReposLoading(true);
    setReposError(null);
    try {
      const params = new URLSearchParams({ page: String(page), perPage: '100' });
      if (options.installationId) params.set('installationId', options.installationId);
      if (options.q?.trim()) params.set('q', options.q.trim());
      if (options.refresh) params.set('refresh', 'true');
      const res = await apiFetch<{
        repositories: GitHubRepoOption[];
        totalCount: number;
        hasMore: boolean;
        truncated: boolean;
        errors: GitHubRepoError[];
      }>(`/api/github/repositories?${params.toString()}`);
      setRepos((prev) => {
        if (page === 1) return res.repositories;
        const seen = new Set(prev.map((r) => r.id));
        return [...prev, ...res.repositories.filter((r) => !seen.has(r.id))];
      });
      setReposTotalCount(res.totalCount);
      setHasMoreRepos(res.hasMore);
      setReposTruncated(res.truncated);
      setRepoErrors(res.errors ?? []);
    } catch (err) {
      const apiErr = err as { status?: number; message?: string; details?: unknown };
      if (apiErr.status === 403 || apiErr.status === 401) {
        setReposError('GitHub connection was revoked or is inaccessible. Reconnect GitHub to continue.');
        setRepoErrors([]);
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

  const loadBranches = async (installationId: string | null, repo: GitHubRepoOption) => {
    setBranchesLoading(true);
    setBranchesError(null);
    setSelectedBranch(null);
    setBranchSearch('');
    try {
      const params = new URLSearchParams();
      if (installationId) params.set('installationId', installationId);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await apiFetch<{ repository: GitHubRepoOption; branches: GitHubBranchOption[] }>(
        `/api/github/repositories/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/branches${query}`,
      );
      setBranches(res.branches);
      const defaultBranch = res.branches.find((b) => b.name === res.repository.defaultBranch);
      setSelectedBranch(defaultBranch?.name ?? res.branches[0]?.name ?? null);
    } catch (err) {
      const apiErr = err as { status?: number; message?: string };
      if (apiErr.status === 403 || apiErr.status === 404) {
        setBranchesError('This repository is not accessible to any connected GitHub installation. Check repository access in GitHub App settings.');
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
    const connectedInstallationId = searchParams.get('installationId');
    if (connected === 'connected') {
      const account = searchParams.get('account');
      setGithubNotice(
        account
          ? `Connected @${account}. Browse all authorized personal and organization repositories below, or enter a URL manually.`
          : 'GitHub App connected. Select a repository and branch, or enter a URL manually.',
      );
      if (connectedInstallationId) setInstallFilter('');
      setBrowseOpen(true);
    } else if (connected === 'error') {
      setGithubConnectError(GITHUB_CALLBACK_REASONS[reason ?? ''] ?? 'GitHub connection failed.');
    }
    void loadGithubStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!browseOpen) return;
    const timer = setTimeout(() => {
      void loadRepositories({ page: 1, q: repoSearch, installationId: installFilter || undefined });
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browseOpen, repoSearch, installFilter]);

  const groupedRepos = useMemo(() => {
    const needle = repoSearch.trim().toLowerCase();
    const groups = new Map<
      string,
      {
        owner: string;
        ownerType: string;
        avatarUrl: string | null;
        configureUrl: string | null;
        repos: GitHubRepoOption[];
      }
    >();
    for (const repo of repos) {
      if (needle && !repo.fullName.toLowerCase().includes(needle) && !(repo.description ?? '').toLowerCase().includes(needle)) {
        continue;
      }
      const key = repo.owner.toLowerCase();
      let group = groups.get(key);
      if (!group) {
        group = {
          owner: repo.owner,
          ownerType: repo.ownerType,
          avatarUrl: repo.ownerAvatarUrl,
          configureUrl: repo.configureUrl,
          repos: [],
        };
        groups.set(key, group);
      }
      group.repos.push(repo);
    }
    return Array.from(groups.values()).sort((a, b) => a.owner.localeCompare(b.owner, undefined, { sensitivity: 'base' }));
  }, [repos, repoSearch]);

  const visibleBranches = branchSearch.trim()
    ? branches.filter((b) => b.name.toLowerCase().includes(branchSearch.trim().toLowerCase()))
    : branches;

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

  const handleDisconnectGithub = async (installationId: string) => {
    setGithubConnectError(null);
    try {
      await apiFetch(`/api/github/installations/${encodeURIComponent(installationId)}`, {
        method: 'DELETE',
      });
      if (pinnedInstallationId === installationId) setPinnedInstallationId(undefined);
      if (installFilter === installationId) setInstallFilter('');
      setSelectedRepo(null);
      setSelectedBranch(null);
      setGithubNotice(null);
      await loadGithubStatus();
      if (browseOpen) void loadRepositories({ page: 1, q: repoSearch });
    } catch (err) {
      setGithubConnectError(err instanceof Error ? err.message : 'Unable to disconnect GitHub.');
    }
  };

  const handleConfirmRepo = () => {
    if (!selectedRepo || !selectedBranch) return;
    setRepoUrl(selectedRepo.htmlUrl);
    setBranch(selectedBranch);
    setPinnedInstallationId(selectedRepo.installationId ?? undefined);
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
        if (!zipFile.name.toLowerCase().endsWith('.zip')) {
          throw new Error('Only .zip archives are supported.');
        }
        if (zipFile.size > 50 * 1024 * 1024) {
          throw new Error('Archive exceeds the 50MB upload limit.');
        }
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
          installationId: tab === 'GITHUB' ? pinnedInstallationId : undefined,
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

          {/* GitHub App authorization & unified personal/organization repository selection */}
          <div className="rounded border border-pl-border bg-pl-bg p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-pl-text">GitHub Accounts &amp; Organizations</p>
                <p className="mt-0.5 text-[11px] text-pl-muted">
                  Install the read-only GitHub App on your personal account and any organizations you manage. Only
                  repositories authorized by those installations appear. Manual URL entry works without connecting.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {githubLoading && <span className="text-[11px] text-pl-muted">Checking connection...</span>}
                {githubStatus?.configured && (
                  <button
                    type="button"
                    onClick={handleConnectGithub}
                    className="rounded border px-3 py-1.5 text-xs font-medium"
                    style={{ borderColor: 'var(--pl-accent)', color: 'var(--pl-accent-link)' }}
                  >
                    {installations.length > 0 ? 'Install on another account / organization' : 'Connect GitHub'}
                  </button>
                )}
                {installations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setBrowseOpen((open) => !open)}
                    className="rounded border border-pl-border px-3 py-1.5 text-xs text-pl-text hover:border-[var(--pl-accent)]"
                  >
                    {browseOpen ? 'Hide repositories' : `Browse repositories (${installations.length} connected)`}
                  </button>
                )}
              </div>
            </div>

            {installations.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {installations.map((i) => (
                  <div
                    key={i.installationId}
                    className="inline-flex flex-wrap items-center gap-2 rounded border border-pl-border px-2.5 py-1.5 text-xs text-pl-text"
                  >
                    <Check className="h-3.5 w-3.5" style={{ color: 'var(--pl-accent-link)' }} />
                    <span>@{i.accountLogin}</span>
                    <span className="rounded bg-pl-panel px-1.5 py-0.5 font-mono text-[10px] text-pl-muted">
                      {i.accountType === 'User' ? 'Personal' : 'Organization'}
                    </span>
                    <span className="font-mono text-[10px] text-pl-faint">
                      {i.repositorySelection.toLowerCase()}
                    </span>
                    {i.configureUrl && (
                      <a
                        href={i.configureUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[10px] underline"
                        style={{ color: 'var(--pl-accent-link)' }}
                        title="Manage repository access in GitHub"
                      >
                        Configure
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDisconnectGithub(i.installationId)}
                      className="text-[10px] text-pl-muted underline hover:text-pl-text"
                    >
                      Disconnect
                    </button>
                  </div>
                ))}
              </div>
            )}

            {githubStatus && !githubStatus.configured && (
              <p className="mt-3 text-[11px] text-pl-muted">
                GitHub App authorization is not configured on this server. Set{' '}
                <span className="font-mono text-pl-text">{githubStatus.requiredEnvVars.join(', ')}</span> in the API
                environment to enable one-click installation; public repository URLs below still work.
              </p>
            )}

            {githubStatus?.reconciliationWarning && (
              <p className="mt-3 text-[11px] text-pl-muted" role="status">
                {githubStatus.reconciliationWarning}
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

            {browseOpen && (
              <div className="mt-4 space-y-3 border-t border-pl-border pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[200px] flex-1">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-pl-faint" />
                    <input
                      type="search"
                      value={repoSearch}
                      onChange={(e) => setRepoSearch(e.target.value)}
                      className="pl-input pl-9 text-xs"
                      placeholder="Search personal & organization repositories..."
                      aria-label="Search accessible repositories"
                    />
                  </div>
                  {installations.length > 1 && (
                    <select
                      aria-label="Filter by connected account or organization"
                      value={installFilter}
                      onChange={(e) => {
                        setInstallFilter(e.target.value);
                        setSelectedRepo(null);
                        setSelectedBranch(null);
                      }}
                      className="pl-input max-w-xs text-xs"
                    >
                      <option value="">All connected accounts &amp; organizations</option>
                      {installations.map((i) => (
                        <option key={i.installationId} value={i.installationId}>
                          @{i.accountLogin} ({i.accountType === 'User' ? 'Personal' : 'Organization'})
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadRepositories({ page: 1, q: repoSearch, installationId: installFilter || undefined, refresh: true })}
                    disabled={reposLoading}
                    className="inline-flex items-center gap-1 rounded border border-pl-border px-3 py-2 text-xs text-pl-text hover:border-[var(--pl-accent)] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${reposLoading ? 'animate-spin' : ''}`} /> Refresh
                  </button>
                </div>

                {reposError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-500/40 p-3 text-[11px] text-red-400">
                    <span>{reposError}</span>
                    <button
                      type="button"
                      onClick={() => void loadRepositories({ page: 1, q: repoSearch, installationId: installFilter || undefined })}
                      className="inline-flex items-center gap-1 underline"
                    >
                      <RefreshCw className="h-3 w-3" /> Retry
                    </button>
                  </div>
                )}

                {repoErrors.length > 0 && (
                  <div className="space-y-2">
                    {repoErrors.map((err, idx) => (
                      <div
                        key={`${err.installationId ?? err.reason}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-pl-border bg-pl-panel p-3 text-[11px] text-pl-muted"
                      >
                        <span>
                          {err.accountLogin ? `@${err.accountLogin}: ` : ''}
                          {err.message}
                          {err.retryAfterSeconds ? ` (retry after ${err.retryAfterSeconds}s)` : ''}
                        </span>
                        {err.reason === 'NO_INSTALLATION' ? (
                          <button
                            type="button"
                            onClick={handleConnectGithub}
                            className="underline"
                            style={{ color: 'var(--pl-accent-link)' }}
                          >
                            Install Prooflayer on GitHub →
                          </button>
                        ) : err.configureUrl ? (
                          <a
                            href={err.configureUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline"
                            style={{ color: 'var(--pl-accent-link)' }}
                          >
                            Configure in GitHub →
                          </a>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}

                {reposLoading && repos.length === 0 ? (
                  <p className="text-[11px] text-pl-muted">Loading authorized repositories from GitHub...</p>
                ) : !reposError && groupedRepos.length === 0 ? (
                  <div className="rounded border border-pl-border bg-pl-panel p-3 text-[11px] text-pl-muted">
                    {reposTotalCount === 0 && !repoSearch.trim() ? (
                      <>
                        No repositories are authorized through the connected GitHub App installations. If an organization
                        repository is missing, install Prooflayer on that organization or grant additional repositories in
                        GitHub App settings.{' '}
                        <button type="button" onClick={handleConnectGithub} className="underline" style={{ color: 'var(--pl-accent-link)' }}>
                          Add an installation →
                        </button>
                      </>
                    ) : (
                      'No repositories match your search.'
                    )}
                  </div>
                ) : !reposError ? (
                  <div className="max-h-72 space-y-3 overflow-y-auto rounded border border-pl-border p-2">
                    {groupedRepos.map((group) => (
                      <div key={group.owner}>
                        <div className="flex items-center gap-2 border-b border-pl-border px-2 py-1.5 text-[11px] font-medium text-pl-text">
                          <span>@{group.owner}</span>
                          <span className="rounded bg-pl-panel px-1.5 py-0.5 font-mono text-[10px] text-pl-muted">
                            {group.ownerType === 'User' ? 'Personal account' : 'Organization'}
                          </span>
                          <span className="font-mono text-[10px] text-pl-faint">{group.repos.length}</span>
                        </div>
                        <div className="mt-1 space-y-1">
                          {group.repos.map((repo) => {
                            const active = selectedRepo?.id === repo.id;
                            return (
                              <button
                                key={repo.id}
                                type="button"
                                onClick={() => {
                                  setSelectedRepo(repo);
                                  void loadBranches(repo.installationId, repo);
                                }}
                                className="flex w-full items-center justify-between gap-3 rounded px-2.5 py-2 text-left text-xs hover:bg-[var(--pl-accent-subtle)]"
                                style={active ? { backgroundColor: 'var(--pl-accent-subtle)' } : undefined}
                              >
                                <span className="min-w-0 truncate text-pl-text">
                                  <span className="font-medium">{repo.name}</span>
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
                      </div>
                    ))}
                  </div>
                ) : null}

                {!reposError && (hasMoreRepos || reposTruncated) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-pl-muted">
                    <span>
                      Showing {repos.length} of {reposTotalCount} authorized repositories
                      {reposTruncated ? ' (some installations have more repositories; use search to narrow results)' : ''}
                    </span>
                    {hasMoreRepos && (
                      <button
                        type="button"
                        onClick={() => void loadRepositories({ page: Math.floor(repos.length / 100) + 1, q: repoSearch, installationId: installFilter || undefined })}
                        disabled={reposLoading}
                        className="underline disabled:opacity-50"
                        style={{ color: 'var(--pl-accent-link)' }}
                      >
                        Load more
                      </button>
                    )}
                  </div>
                )}

                {selectedRepo && (
                  <div className="rounded border border-pl-border bg-pl-panel p-3">
                    <p className="text-xs font-medium text-pl-text">
                      Branch for <span className="font-mono">{selectedRepo.fullName}</span>
                      <span className="ml-2 font-mono text-[10px] text-pl-faint">
                        ({selectedRepo.private ? 'PRIVATE' : 'PUBLIC'} · via @{selectedRepo.installationAccount ?? selectedRepo.owner})
                      </span>
                    </p>
                    {branchesLoading ? (
                      <p className="mt-2 text-[11px] text-pl-muted">Loading branches...</p>
                    ) : branchesError ? (
                      <p className="mt-2 text-[11px] text-red-400">{branchesError}</p>
                    ) : branches.length === 0 ? (
                      <p className="mt-2 text-[11px] text-pl-muted">No branches found in this repository.</p>
                    ) : (
                      <div className="mt-2 space-y-2">
                        {branches.length > 10 && (
                          <input
                            type="search"
                            value={branchSearch}
                            onChange={(e) => setBranchSearch(e.target.value)}
                            className="pl-input max-w-xs text-xs"
                            placeholder="Filter branches..."
                            aria-label="Filter branches"
                          />
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={selectedBranch ?? ''}
                            onChange={(e) => setSelectedBranch(e.target.value)}
                            className="pl-input max-w-xs text-xs"
                            aria-label="Select branch"
                          >
                            {visibleBranches.map((b) => (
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
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {selectedRepo && !browseOpen && pinnedInstallationId && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-pl-border px-3 py-2 text-[11px] text-pl-text">
                <span>
                  Connected selection: <span className="font-mono">{selectedRepo.fullName}</span> @{' '}
                  <span className="font-mono">{selectedBranch}</span>
                  <span className="ml-2 text-pl-faint">
                    ({selectedRepo.private ? 'PRIVATE' : 'PUBLIC'} · installation {pinnedInstallationId})
                  </span>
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
                    setPinnedInstallationId(undefined);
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
            before entering isolated storage and worker inspection. A single wrapper folder (for example, a GitHub or
            macOS style download) is unwrapped automatically so all five source scanners inspect your real project root.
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
            {zipFile && (
              <p className="mt-1.5 font-mono text-[11px] text-pl-faint">
                {zipFile.name} · {(zipFile.size / 1024 / 1024).toFixed(2)} MB
              </p>
            )}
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

