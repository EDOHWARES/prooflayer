'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ProoflayerLogo } from '@/components/brand/ProoflayerLogo';
import { apiFetch, setStoredToken } from '@/lib/api';

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError('Password must be at least 10 characters long.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          organizationName: organizationName || undefined,
        }),
      });
      setStoredToken(res.token);
      router.push('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register account');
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
          <h1 className="font-heading text-xl font-semibold text-pl-text">Create your Prooflayer workspace</h1>
          <p className="mt-1.5 text-sm text-pl-muted">Know what&apos;s vulnerable. Know how to fix it.</p>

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
              <label htmlFor="signup-name" className="mb-1.5 block text-xs font-medium text-pl-muted">
                Full Name
              </label>
              <input
                id="signup-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="pl-input"
                placeholder="Alex Rivera"
              />
            </div>

            <div>
              <label htmlFor="signup-org" className="mb-1.5 block text-xs font-medium text-pl-muted">
                Organization / Team Name
              </label>
              <input
                id="signup-org"
                type="text"
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                className="pl-input"
                placeholder="Acme Engineering"
              />
            </div>

            <div>
              <label htmlFor="signup-email" className="mb-1.5 block text-xs font-medium text-pl-muted">
                Work Email
              </label>
              <input
                id="signup-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-input"
                placeholder="alex@acme.dev"
              />
            </div>

            <div>
              <label htmlFor="signup-password" className="mb-1.5 block text-xs font-medium text-pl-muted">
                Password (min. 10 characters)
              </label>
              <input
                id="signup-password"
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-input"
                placeholder="Create a strong password"
              />
            </div>

            <button type="submit" disabled={loading} className="pl-btn-primary w-full py-2.5 text-sm">
              {loading ? 'Provisioning workspace...' : 'Create workspace'}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-pl-muted">
            Already have an account?{' '}
            <Link href="/login" className="font-medium hover:underline" style={{ color: 'var(--pl-accent-link)' }}>
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

