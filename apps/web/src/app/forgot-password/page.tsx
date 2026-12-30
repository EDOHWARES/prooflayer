'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ProoflayerLogo } from '@/components/brand/ProoflayerLogo';
import { apiFetch } from '@/lib/api';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/password-reset/request', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setStatusMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process reset request');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-pl-bg px-4 py-12 text-pl-text">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <Link href="/">
            <ProoflayerLogo size="lg" />
          </Link>
        </div>

        <div className="pl-panel p-8">
          <h1 className="font-heading text-xl font-semibold text-pl-text">Password recovery</h1>
          <p className="mt-1.5 text-sm text-pl-muted">
            Enter your account email to generate a secure password reset token.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded border px-3 py-2.5 text-xs"
              style={{
                backgroundColor: 'var(--pl-sev-critical-bg)',
                borderColor: 'var(--pl-sev-critical-fg)',
                color: 'var(--pl-sev-critical-fg)',
              }}
            >
              {error}
            </div>
          )}

          {statusMessage && (
            <div className="mt-4 rounded border border-pl-border bg-pl-subtle px-3 py-2.5 text-xs text-pl-text">
              {statusMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="reset-email" className="mb-1.5 block text-xs font-medium text-pl-muted">
                Account Email
              </label>
              <input
                id="reset-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-input"
                placeholder="you@company.com"
              />
            </div>

            <button type="submit" disabled={loading} className="pl-btn-primary w-full py-2.5 text-sm">
              {loading ? 'Generating token...' : 'Request reset'}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-pl-muted">
            <Link href="/login" className="hover:underline" style={{ color: 'var(--pl-accent-link)' }}>
              Return to sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

