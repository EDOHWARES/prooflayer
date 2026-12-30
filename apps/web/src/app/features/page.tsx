import React from 'react';
import Link from 'next/link';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicHeader } from '@/components/layout/PublicHeader';

export const metadata = { title: 'Features' };

const FEATURE_GROUPS = [
  {
    heading: 'Four Submission Channels',
    items: [
      'GitHub public and private repository scanning with exact commit SHA traceability.',
      'Validated ZIP archive upload with zip-slip, symlink, nesting, and decompression bomb defense.',
      'Official Prooflayer CLI that excludes .env, private keys, and credentials before upload.',
      'Live application URL inspection with domain ownership verification and authorization records.',
    ],
  },
  {
    heading: 'Unified Findings & Risk Engine',
    items: [
      'Stable SHA-256 issue fingerprinting separates persistent SecurityIssues from per-scan occurrences.',
      'Full lifecycle tracking: Open, In Progress, Fixed Pending Verification, Verified Fixed, Accepted Risk, False Positive.',
      'Explainable 0–100 Security Posture Score with severity penalty breakdowns and honest coverage disclosure.',
      'Side-by-side scan comparison highlighting newly introduced, resolved, and persistent issues.',
    ],
  },
  {
    heading: 'Evidence-Grounded AI Intelligence',
    items: [
      'Provider-independent LLM integration (OpenAI, Anthropic, Gemini, OpenAI-compatible) with strict JSON schema validation.',
      'Automatic secret redaction and prompt-injection delimiters before external LLM calls.',
      'Plain-English explanations alongside technical impact, framework code examples, and verification steps.',
      'Clear separation between deterministic scanner output and AI-generated interpretation.',
    ],
  },
];

export default function FeaturesPage() {
  return (
    <div className="flex min-h-screen flex-col bg-pl-bg text-pl-text">
      <PublicHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-wider" style={{ color: 'var(--pl-accent-link)' }}>
            Platform Architecture
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold text-pl-text">Prooflayer Features</h1>
          <p className="mt-3 text-sm leading-relaxed text-pl-muted">
            Application security intelligence for modern developers — designed from the ground up for precision,
            reproducibility, and developer velocity.
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {FEATURE_GROUPS.map((group) => (
            <section key={group.heading} className="pl-panel p-6">
              <h2 className="font-heading text-base font-semibold text-pl-text">{group.heading}</h2>
              <ul className="mt-4 space-y-3 text-sm text-pl-muted">
                {group.items.map((item) => (
                  <li key={item} className="flex gap-2.5">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#D8F36A]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="mt-12 flex items-center gap-4">
          <Link href="/signup" className="pl-btn-primary px-5 py-2.5 text-sm">
            Start free workspace
          </Link>
          <Link href="/capabilities" className="pl-btn-secondary px-5 py-2.5 text-sm">
            Inspect scanner capabilities
          </Link>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}

