import React from 'react';

const SEVERITY_STYLES: Record<string, { bg: string; fg: string; label: string }> = {
  CRITICAL: { bg: 'var(--pl-sev-critical-bg)', fg: 'var(--pl-sev-critical-fg)', label: 'Critical' },
  HIGH: { bg: 'var(--pl-sev-high-bg)', fg: 'var(--pl-sev-high-fg)', label: 'High' },
  MEDIUM: { bg: 'var(--pl-sev-medium-bg)', fg: 'var(--pl-sev-medium-fg)', label: 'Medium' },
  LOW: { bg: 'var(--pl-sev-low-bg)', fg: 'var(--pl-sev-low-fg)', label: 'Low' },
  INFO: { bg: 'var(--pl-sev-info-bg)', fg: 'var(--pl-sev-info-fg)', label: 'Info' },
};

export function SeverityBadge({ severity }: { severity: string }) {
  const s = SEVERITY_STYLES[severity] ?? SEVERITY_STYLES.INFO!;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium tracking-tight"
      style={{ backgroundColor: s.bg, color: s.fg }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: s.fg }} />
      {s.label}
    </span>
  );
}

export function FindingStatusBadge({ status }: { status: string }) {
  const isResolved = status === 'VERIFIED_FIXED';
  const isPending = status === 'FIXED_PENDING_VERIFICATION' || status === 'IN_PROGRESS';
  const label = status.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

  const style = isResolved
    ? { bg: 'var(--pl-sev-resolved-bg)', fg: 'var(--pl-sev-resolved-fg)' }
    : isPending
      ? { bg: 'var(--pl-sev-medium-bg)', fg: 'var(--pl-sev-medium-fg)' }
      : { bg: 'var(--pl-bg-subtle)', fg: 'var(--pl-text-secondary)' };

  return (
    <span
      className="inline-flex items-center rounded border border-pl-border px-2 py-0.5 text-xs font-medium"
      style={{ backgroundColor: style.bg, color: style.fg }}
    >
      {label}
    </span>
  );
}

export function ScanStatusBadge({ status }: { status: string }) {
  const isDone = status === 'COMPLETED';
  const isFailed = status === 'FAILED' || status === 'CANCELLED';
  const isRunning = status === 'QUEUED' || status === 'PREPARING' || status === 'SCANNING' || status === 'ANALYZING';

  const style = isDone
    ? { bg: 'var(--pl-sev-resolved-bg)', fg: 'var(--pl-sev-resolved-fg)' }
    : isFailed
      ? { bg: 'var(--pl-sev-critical-bg)', fg: 'var(--pl-sev-critical-fg)' }
      : { bg: 'var(--pl-accent-subtle)', fg: 'var(--pl-accent-link)' };

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-mono text-[11px] font-medium"
      style={{ backgroundColor: style.bg, color: style.fg }}
    >
      {isRunning && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {status}
    </span>
  );
}

