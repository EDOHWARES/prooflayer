import React from 'react';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicHeader } from '@/components/layout/PublicHeader';

export const metadata = { title: 'How It Works' };

const LIFECYCLE = [
  {
    step: '01',
    title: 'Submit Application',
    detail:
      'Connect a GitHub repository, upload a ZIP archive, submit via the Prooflayer CLI, or register a live application URL with domain ownership verification.',
  },
  {
    step: '02',
    title: 'Queue & Isolate',
    detail:
      'The API validates input and enqueues an asynchronous BullMQ job. The worker prepares an isolated temporary workspace and never executes uploaded scripts or lifecycle hooks.',
  },
  {
    step: '03',
    title: 'Execute Security Engines',
    detail:
      'Source scans run Prooflayer Static AST, Semgrep, Gitleaks, OSV-Scanner, and Trivy. Live assessments inspect TLS, headers, cookies, redirects, exposed paths, and authorized OWASP ZAP DAST.',
  },
  {
    step: '04',
    title: 'Normalize & Score',
    detail:
      'Findings are deduplicated with stable SHA-256 fingerprints, secrets are redacted, and an explainable Security Posture Score (0–100) is calculated with full coverage disclosure.',
  },
  {
    step: '05',
    title: 'Remediate & Verify',
    detail:
      'Review plain-English + technical guidance, complete your prioritized developer checklist, mark issues Fixed Pending Verification, and rescan to confirm resolution.',
  },
];

export default function HowItWorksPage() {
  return (
    <div className="flex min-h-screen flex-col bg-pl-bg text-pl-text">
      <PublicHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-16 sm:px-6 lg:px-8">
        <h1 className="font-heading text-3xl font-semibold text-pl-text">How Prooflayer Works</h1>
        <p className="mt-3 max-w-2xl text-sm text-pl-muted">
          From submission to verified remediation — every scan executes asynchronously in isolated worker environments.
        </p>

        <div className="mt-10 space-y-4">
          {LIFECYCLE.map((s) => (
            <div key={s.step} className="pl-panel flex flex-col gap-3 p-6 sm:flex-row sm:items-start sm:gap-6">
              <span className="font-mono text-sm font-semibold" style={{ color: 'var(--pl-accent-link)' }}>
                {s.step}
              </span>
              <div>
                <h2 className="font-heading text-base font-semibold text-pl-text">{s.title}</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-pl-muted">{s.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}

