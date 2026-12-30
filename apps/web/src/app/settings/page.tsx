'use client';

import React, { useEffect, useState } from 'react';
import { KeyRound, Trash2 } from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { useTheme } from '@/components/providers/ThemeProvider';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { apiFetch } from '@/lib/api';

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  createdAt: string;
}

interface MemberRow {
  id: string;
  role: string;
  user: { id: string; email: string; name: string };
}

interface AuditLogRow {
  id: string;
  action: string;
  resourceType: string;
  createdAt: string;
  user: { email: string } | null;
}

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [orgName, setOrgName] = useState('');
  const [retentionDays, setRetentionDays] = useState(30);
  const [emailNotifications, setEmailNotifications] = useState(true);

  const [apiKeys, setApiKeys] = useState<ApiKeyRow[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [createdKeySecret, setCreatedKeySecret] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyRow | null>(null);

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('MEMBER');
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [githubStatus, setGithubStatus] = useState<{ oauthConfigured: boolean; requiredEnvVars: string[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadSettings = async () => {
    const [meRes, keyRes, memRes, ghRes] = await Promise.all([
      apiFetch<{
        user: { name: string; email: string; emailNotifications: boolean };
        organization: { name: string; retentionDays: number; role: string };
      }>('/api/auth/me'),
      apiFetch<{ apiKeys: ApiKeyRow[] }>('/api/api-keys'),
      apiFetch<{ members: MemberRow[] }>('/api/organizations/members'),
      apiFetch<{ oauthConfigured: boolean; requiredEnvVars: string[] }>('/api/auth/github/status'),
    ]);

    setName(meRes.user.name);
    setEmail(meRes.user.email);
    setEmailNotifications(meRes.user.emailNotifications);
    setOrgName(meRes.organization.name);
    setRetentionDays(meRes.organization.retentionDays);
    setApiKeys(keyRes.apiKeys);
    setMembers(memRes.members);
    setGithubStatus(ghRes);

    if (meRes.organization.role === 'OWNER' || meRes.organization.role === 'ADMIN') {
      apiFetch<{ logs: AuditLogRow[] }>('/api/organizations/audit-logs')
        .then((r) => setAuditLogs(r.logs))
        .catch(() => undefined);
    }
  };

  useEffect(() => {
    loadSettings().catch(() => undefined);
  }, []);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/auth/me', {
      method: 'PATCH',
      body: JSON.stringify({ name, emailNotifications, themePreference: theme }),
    });
    setMessage('Profile & notification preferences saved.');
  };

  const saveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/organizations/current', {
      method: 'PATCH',
      body: JSON.stringify({ name: orgName, retentionDays }),
    });
    setMessage('Organization & retention settings updated.');
  };

  const createApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch<{ plaintextKey: string }>('/api/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name: newKeyName }),
    });
    setCreatedKeySecret(res.plaintextKey);
    setNewKeyName('');
    await loadSettings();
  };

  const revokeKey = async () => {
    if (!revokeTarget) return;
    await apiFetch(`/api/api-keys/${revokeTarget.id}`, { method: 'DELETE' });
    setRevokeTarget(null);
    await loadSettings();
  };

  const inviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/organizations/members', {
      method: 'POST',
      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
    });
    setInviteEmail('');
    setMessage('Team member added to organization.');
    await loadSettings();
  };

  return (
    <DashboardShell>
      <div className="space-y-6">
        <div>
          <h1 className="font-heading text-2xl font-semibold text-pl-text">Workspace Settings</h1>
          <p className="mt-1 text-sm text-pl-muted">
            Manage profile preferences, theme, organization retention, team RBAC, GitHub connections, and CLI API keys.
          </p>
        </div>

        {message && (
          <div className="pl-panel border-pl-accent/40 p-3.5 text-xs text-pl-text">{message}</div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Profile & Theme */}
          <form onSubmit={saveProfile} className="pl-panel space-y-4 p-6">
            <h2 className="font-heading text-base font-semibold text-pl-text">Profile &amp; Theme</h2>
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Full Name</label>
              <input className="pl-input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Email</label>
              <input className="pl-input opacity-70" value={email} disabled />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-pl-muted">Interface Theme</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  className={theme === 'dark' ? 'pl-btn-primary px-3 py-1.5 text-xs' : 'pl-btn-secondary px-3 py-1.5 text-xs'}
                >
                  Dark
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  className={theme === 'light' ? 'pl-btn-primary px-3 py-1.5 text-xs' : 'pl-btn-secondary px-3 py-1.5 text-xs'}
                >
                  Light
                </button>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-pl-muted">
              <input
                type="checkbox"
                checked={emailNotifications}
                onChange={(e) => setEmailNotifications(e.target.checked)}
              />
              Receive security scan notifications
            </label>
            <button type="submit" className="pl-btn-primary px-4 py-2 text-xs">
              Save profile
            </button>
          </form>

          {/* Organization & Data Retention */}
          <form onSubmit={saveOrg} className="pl-panel space-y-4 p-6">
            <h2 className="font-heading text-base font-semibold text-pl-text">Organization &amp; Data Retention</h2>
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Organization Name</label>
              <input className="pl-input" value={orgName} onChange={(e) => setOrgName(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs text-pl-muted">Artifact Retention Policy (Days)</label>
              <input
                type="number"
                min={1}
                max={365}
                className="pl-input"
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
              />
            </div>
            <div className="rounded border border-pl-border bg-pl-bg p-3 text-xs text-pl-muted">
              <strong className="text-pl-text">GitHub OAuth Status: </strong>
              {githubStatus?.oauthConfigured
                ? 'Configured for private repositories.'
                : `Public repositories supported. Private repository OAuth requires: ${githubStatus?.requiredEnvVars.join(', ') ?? 'GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET'}.`}
            </div>
            <button type="submit" className="pl-btn-primary px-4 py-2 text-xs">
              Update organization
            </button>
          </form>
        </div>

        {/* API Keys & CLI Authentication */}
        <section className="pl-panel space-y-4 p-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4" style={{ color: 'var(--pl-accent-link)' }} />
            <h2 className="font-heading text-base font-semibold text-pl-text">API Keys &amp; CLI Authentication</h2>
          </div>

          <form onSubmit={createApiKey} className="flex flex-wrap gap-3">
            <input
              required
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              className="pl-input max-w-sm"
              placeholder="Key label (e.g. GitHub Actions CI or Laptop CLI)"
            />
            <button type="submit" className="pl-btn-primary px-4 py-2 text-xs">
              Generate API key
            </button>
          </form>

          {createdKeySecret && (
            <div className="rounded border border-pl-accent bg-pl-accent-subtle p-4 font-mono text-xs text-pl-text">
              <p className="font-semibold">Copy your new API key now — it will not be shown again:</p>
              <p className="mt-1 select-all">{createdKeySecret}</p>
            </div>
          )}

          <div className="divide-y divide-pl-border">
            {apiKeys.length === 0 ? (
              <p className="py-3 text-xs text-pl-faint">No active API keys.</p>
            ) : (
              apiKeys.map((k) => (
                <div key={k.id} className="flex items-center justify-between py-3 text-xs">
                  <div>
                    <p className="font-medium text-pl-text">{k.name}</p>
                    <p className="font-mono text-pl-faint">
                      {k.prefix}•••• · Created {new Date(k.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevokeTarget(k)}
                    className="rounded p-1.5 text-pl-faint hover:text-red-400"
                    aria-label={`Revoke ${k.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Team Members & Audit Logs */}
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="pl-panel space-y-4 p-6">
            <h2 className="font-heading text-base font-semibold text-pl-text">Team Members &amp; Roles</h2>
            <form onSubmit={inviteMember} className="flex flex-wrap gap-2">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="pl-input flex-1"
                placeholder="teammate@company.com"
              />
              <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="pl-input w-32">
                <option value="MEMBER">Member</option>
                <option value="ADMIN">Admin</option>
                <option value="VIEWER">Viewer</option>
              </select>
              <button type="submit" className="pl-btn-secondary px-3 py-2 text-xs">
                Add
              </button>
            </form>
            <div className="divide-y divide-pl-border text-xs">
              {members.map((m) => (
                <div key={m.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-medium text-pl-text">{m.user.name}</p>
                    <p className="text-pl-faint">{m.user.email}</p>
                  </div>
                  <span className="font-mono text-pl-muted">{m.role}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="pl-panel space-y-4 p-6">
            <h2 className="font-heading text-base font-semibold text-pl-text">Recent Security Audit Log</h2>
            <div className="max-h-64 space-y-2 overflow-y-auto text-xs">
              {auditLogs.length === 0 ? (
                <p className="text-pl-faint">Audit events appear here for Admin and Owner roles.</p>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="flex items-center justify-between border-b border-pl-border pb-2">
                    <div>
                      <p className="font-mono text-pl-text">{log.action}</p>
                      <p className="text-pl-faint">{log.user?.email ?? 'system'}</p>
                    </div>
                    <span className="font-mono text-[11px] text-pl-faint">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title={`Revoke API key "${revokeTarget?.name ?? ''}"?`}
        description="Any CLI sessions or CI/CD pipelines using this API key will immediately stop working."
        confirmLabel="Revoke key"
        destructive
        onCancel={() => setRevokeTarget(null)}
        onConfirm={revokeKey}
      />
    </DashboardShell>
  );
}

