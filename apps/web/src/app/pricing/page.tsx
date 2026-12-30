import React from 'react';
import Link from 'next/link';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicHeader } from '@/components/layout/PublicHeader';

export const metadata = { title: 'Pricing' };

const TIERS = [
  {
    name: 'Developer',
    price: '$0',
    cadence: 'Self-hosted / Starter',
    summary: 'For solo developers and open-source builders verifying applications before launch.',
    features: [
      'GitHub public repo, ZIP, and CLI source scans',
      'Live passive TLS, headers, and cookie checks',
      'Normalized findings & deterministic remediation',
      'JSON & PDF security reports',
    ],
    cta: 'Get started',
    highlighted: false,
  },
  {
    name: 'Team',
    price: '$49',
    cadence: 'per month',
    summary: 'For growing engineering teams running continuous code and authorized live assessments.',
    features: [
      'Unlimited projects & team role-based access control',
      'Private GitHub repository OAuth integration',
      'AI-assisted developer remediation guidance',
      'Authorized controlled OWASP ZAP DAST & audit logs',
    ],
    cta: 'Create team workspace',
    highlighted: true,
  },
  {
    name: 'Organization',
    price: 'Custom',
    cadence: 'Dedicated infrastructure',
    summary: 'For security-conscious organizations needing custom retention, SSO, and isolated runners.',
    features: [
      'Dedicated isolated scanner worker pools',
      'Custom S3 artifact retention policies',
      'Authenticated API & application DAST profiles',
      'Priority support & compliance export feeds',
    ],
    cta: 'Start evaluation',
    highlighted: false,
  },
];

export default function PricingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-pl-bg text-pl-text">
      <PublicHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-16 sm:px-6 lg:px-8">
        <h1 className="font-heading text-3xl font-semibold text-pl-text">Pricing Foundation</h1>
        <p className="mt-3 max-w-2xl text-sm text-pl-muted">
          Start free with the self-hosted or developer workspace, and scale into team RBAC and dedicated scanning runners.
        </p>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {TIERS.map((tier) => (
            <div
              key={tier.name}
              className="pl-panel flex flex-col justify-between p-6"
              style={tier.highlighted ? { borderColor: 'var(--pl-accent)' } : undefined}
            >
              <div>
                <h2 className="font-heading text-lg font-semibold text-pl-text">{tier.name}</h2>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="font-heading text-3xl font-semibold text-pl-text">{tier.price}</span>
                  <span className="text-xs text-pl-faint">{tier.cadence}</span>
                </div>
                <p className="mt-3 text-sm text-pl-muted">{tier.summary}</p>
                <ul className="mt-6 space-y-2.5 text-sm text-pl-muted">
                  {tier.features.map((f) => (
                    <li key={f} className="flex gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#D8F36A]" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Link
                href="/signup"
                className={`mt-8 block px-4 py-2.5 text-center text-sm ${
                  tier.highlighted ? 'pl-btn-primary' : 'pl-btn-secondary'
                }`}
              >
                {tier.cta}
              </Link>
            </div>
          ))}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}

