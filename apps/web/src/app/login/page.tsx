'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ProoflayerLogo } from '@/components/brand/ProoflayerLogo';
import { apiFetch, setStoredToken } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setStoredToken(res.token);
      router.push('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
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
          <h1 className="font-heading text-xl font-semibold text-pl-text">Sign in to Prooflayer</h1>
          <p className="mt-1.5 text-sm text-pl-muted">Access your application security workspace.</p>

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

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="login-email" className="mb-1.5 block text-xs font-medium text-pl-muted">
                Work Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-input"
                placeholder="you@company.com"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="login-password" className="block text-xs font-medium text-pl-muted">
                  Password
                </label>
                <Link href="/forgot-password" className="text-xs hover:underline" style={{ color: 'var(--pl-accent-link)' }}>
                  Forgot password?
                </Link>
              </div>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-input"
                placeholder="••••••••••••"
              />
            </div>

            <button type="submit" disabled={loading} className="pl-btn-primary w-full py-2.5 text-sm">
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-pl-muted">
            New to Prooflayer?{' '}
            <Link href="/signup" className="font-medium hover:underline" style={{ color: 'var(--pl-accent-link)' }}>
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

