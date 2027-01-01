'use client';

import React from 'react';

export interface DetectedStack {
  languages?: string[];
  frameworks?: string[];
  packageManagers?: string[];
  infrastructure?: string[];
  hasLockfile?: boolean;
  fileCount?: number;
}

interface DetectedStackPanelProps {
  stack: DetectedStack | null | undefined;
  compact?: boolean;
  title?: string;
}

const CATEGORIES: Array<{ key: keyof DetectedStack; label: string }> = [
  { key: 'languages', label: 'Languages' },
  { key: 'frameworks', label: 'Frameworks' },
  { key: 'packageManagers', label: 'Package managers' },
  { key: 'infrastructure', label: 'Infrastructure' },
];

function unique(values: string[] | undefined): string[] {
  return Array.from(new Set(values ?? [])).filter(Boolean);
}

export function DetectedStackPanel({ stack, compact = false, title = 'Detected Tech Stack' }: DetectedStackPanelProps) {
  const groups = CATEGORIES.map(({ key, label }) => ({
    label,
    values: unique(stack?.[key] as string[] | undefined),
  }));
  const total = groups.reduce((sum, group) => sum + group.values.length, 0);
  if (total === 0) return null;

  if (compact) {
    return (
      <div className="mt-1.5 flex flex-wrap gap-1">
        {groups
          .filter((group) => group.label === 'Languages' || group.label === 'Frameworks')
          .flatMap((group) => group.values.slice(0, 3))
          .map((tag) => (
            <span
              key={tag}
              className="rounded border border-pl-border bg-pl-subtle px-1.5 py-0.5 font-mono text-[10px] text-pl-muted"
            >
              {tag}
            </span>
          ))}
      </div>
    );
  }

  return (
    <div className="pl-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-pl-border pb-3">
        <h2 className="font-heading text-sm font-semibold text-pl-text">{title}</h2>
        {stack?.fileCount !== undefined && (
          <span className="font-mono text-[11px] text-pl-faint">{stack.fileCount} source files inspected</span>
        )}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {groups.map((group) => (
          <div key={group.label}>
            <p className="font-mono text-[10px] uppercase tracking-wider text-pl-faint">{group.label}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {group.values.length > 0 ? (
                group.values.map((tag) => (
                  <span
                    key={tag}
                    className="rounded border border-pl-border bg-pl-subtle px-2 py-0.5 font-mono text-xs text-pl-text"
                  >
                    {tag}
                  </span>
                ))
              ) : (
                <span className="font-mono text-[11px] text-pl-faint">—</span>
              )}
            </div>
          </div>
        ))}
      </div>
      {stack?.hasLockfile && (
        <p className="mt-3 font-mono text-[10px] text-pl-faint">Dependency lockfile detected for reproducible scans.</p>
      )}
    </div>
  );
}
