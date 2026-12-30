'use client';

import React from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = false,
  loading = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="pl-panel w-full max-w-md p-6 shadow-xl">
        <h2 id="confirm-dialog-title" className="font-heading text-base font-semibold text-pl-text">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-pl-muted">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <button type="button" onClick={onCancel} className="pl-btn-secondary px-4 py-2 text-sm" disabled={loading}>
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={
              destructive
                ? 'rounded-md px-4 py-2 text-sm font-medium text-white transition-opacity disabled:opacity-50'
                : 'pl-btn-primary px-4 py-2 text-sm'
            }
            style={destructive ? { backgroundColor: '#B53D3D' } : undefined}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

