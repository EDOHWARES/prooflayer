'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Bell,
  CheckSquare,
  FileText,
  FolderGit2,
  Globe,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { ProoflayerLogo } from '@/components/brand/ProoflayerLogo';
import { useTheme } from '@/components/providers/ThemeProvider';
import { apiFetch, setStoredToken } from '@/lib/api';

interface MeResponse {
  user: { id: string; email: string; name: string; themePreference: string; isDemo?: boolean };
  organization: { id: string; name: string; slug: string; role: string };
}

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  severity: string;
  readAt: string | null;
  createdAt: string;
}

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/projects', label: 'Projects', icon: FolderGit2 },
  { href: '/scans/new', label: 'New Scan', icon: Plus },
  { href: '/findings', label: 'Findings', icon: Search },
  { href: '/remediation', label: 'Remediation', icon: CheckSquare },
  { href: '/history', label: 'Scan History', icon: History },
  { href: '/live-targets', label: 'Live Targets', icon: Globe },
  { href: '/reports', label: 'Reports', icon: FileText },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<MeResponse>('/api/auth/me')
      .then((data) => {
        if (!active) return;
        setMe(data);
        setLoadingAuth(false);
        return apiFetch<{ notifications: NotificationItem[] }>('/api/organizations/notifications');
      })
      .then((notifRes) => {
        if (active && notifRes) {
          setNotifications(notifRes.notifications);
        }
      })
      .catch(() => {
        if (active) {
          setStoredToken(null);
          router.replace('/login');
        }
      });
    return () => {
      active = false;
    };
  }, [router]);

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setStoredToken(null);
    router.push('/login');
  };

  const unreadCount = notifications.filter((n) => !n.readAt).length;

  const markAllRead = async () => {
    await apiFetch('/api/organizations/notifications/read-all', { method: 'POST' }).catch(() => undefined);
    setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
  };

  if (loadingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-pl-bg">
        <div className="flex flex-col items-center gap-3">
          <ProoflayerLogo size="md" />
          <p className="font-mono text-xs text-pl-muted">Verifying workspace session...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-pl-bg text-pl-text">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-pl-border bg-pl-surface lg:flex">
        <div className="flex h-16 items-center border-b border-pl-border px-5">
          <Link href="/dashboard">
            <ProoflayerLogo size="sm" />
          </Link>
        </div>

        <div className="border-b border-pl-border px-4 py-3">
          <p className="truncate text-xs font-medium text-pl-text">{me?.organization.name}</p>
          <p className="mt-0.5 font-mono text-[11px] uppercase tracking-wider text-pl-faint">
            Role: {me?.organization.role}
          </p>
        </div>

        <nav className="flex-1 space-y-0.5 px-3 py-4" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors ${
                  active
                    ? 'bg-pl-accent-soft font-medium text-pl-text border-l-2 border-pl-accent'
                    : 'text-pl-muted hover:bg-pl-subtle hover:text-pl-text'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" style={active ? { color: 'var(--pl-accent-link)' } : undefined} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-pl-border p-3">
          <div className="flex items-center justify-between px-2 py-1.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-pl-text">{me?.user.name}</p>
              <p className="truncate text-[11px] text-pl-faint">{me?.user.email}</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Log out"
              aria-label="Log out"
              className="rounded p-1.5 text-pl-muted hover:bg-pl-subtle hover:text-pl-text"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-pl-border bg-pl-bg/95 px-4 backdrop-blur-sm sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="rounded-md border border-pl-border p-2 text-pl-text lg:hidden"
              aria-label="Toggle sidebar menu"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
            <span className="hidden items-center gap-2 font-mono text-xs text-pl-faint sm:inline-flex">
              <Activity className="h-3.5 w-3.5" style={{ color: 'var(--pl-accent-link)' }} />
              {me?.user.isDemo ? 'Explicit Sample Workspace (Demo)' : 'Cloud Security Console'}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <Link href="/scans/new" className="pl-btn-primary hidden items-center gap-1.5 px-3 py-1.5 text-xs sm:inline-flex">
              <Plus className="h-3.5 w-3.5" />
              New scan
            </Link>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notifications"
                className="relative rounded-md border border-pl-border p-2 text-pl-muted hover:border-pl-border-strong hover:text-pl-text"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span
                    className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full"
                    style={{ backgroundColor: 'var(--pl-accent)' }}
                  />
                )}
              </button>

              {notifOpen && (
                <div className="pl-panel absolute right-0 mt-2 w-80 p-3 shadow-xl">
                  <div className="flex items-center justify-between border-b border-pl-border pb-2">
                    <span className="text-xs font-semibold text-pl-text">Notifications</span>
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="text-[11px] hover:underline"
                      style={{ color: 'var(--pl-accent-link)' }}
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="mt-2 max-h-64 space-y-2 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="py-4 text-center text-xs text-pl-faint">No notifications yet.</p>
                    ) : (
                      notifications.map((n) => (
                        <div key={n.id} className="rounded border border-pl-border bg-pl-bg p-2.5 text-xs">
                          <p className="font-medium text-pl-text">{n.title}</p>
                          <p className="mt-1 text-pl-muted">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="rounded-md border border-pl-border p-2 text-pl-muted hover:border-pl-border-strong hover:text-pl-text"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="border-b border-pl-border bg-pl-surface px-4 py-3 lg:hidden">
            <nav className="grid grid-cols-2 gap-1.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-2 rounded px-3 py-2 text-xs ${
                      active ? 'bg-pl-accent-soft font-medium text-pl-text' : 'text-pl-muted'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>
        )}

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}

