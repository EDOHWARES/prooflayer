import React from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, FileArchive, GitBranch, Globe, Terminal } from 'lucide-react';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicHeader } from '@/components/layout/PublicHeader';

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-pl-bg text-pl-text">
      <PublicHeader />

      <main className="flex-1">
        {/* Hero */}
        <section className="border-b border-pl-border">
          <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8 lg:py-24">
            <div className="grid items-center gap-12 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <div className="inline-flex items-center gap-2 rounded-full border border-pl-border bg-pl-surface px-3 py-1 font-mono text-xs text-pl-muted">
                  <span className="h-2 w-2 rounded-full bg-[#D8F36A]" />
                  Evidence-backed application security intelligence
                </div>

                <h1 className="mt-6 font-heading text-4xl font-semibold tracking-tight text-pl-text sm:text-5xl">
                  Know what&apos;s vulnerable.
                  <br />
                  <span className="text-pl-muted">Know how to fix it.</span>
                </h1>

                <p className="mt-5 max-w-xl text-base leading-relaxed text-pl-muted">
                  Prooflayer unifies source-code security analysis, authorized live application assessment, and
                  evidence-grounded remediation guidance so modern engineering teams can verify every fix before shipping.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3.5">
                  <Link href="/signup" className="pl-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm">
                    Create workspace
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link href="/how-it-works" className="pl-btn-secondary inline-flex items-center gap-2 px-5 py-2.5 text-sm">
                    See how Prooflayer works
                  </Link>
                </div>

                <div className="mt-10 grid grid-cols-2 gap-4 border-t border-pl-border pt-6 sm:grid-cols-4">
                  {[
                    { icon: GitBranch, label: 'GitHub Repos' },
                    { icon: Globe, label: 'Live App URLs' },
                    { icon: FileArchive, label: 'ZIP Archives' },
                    { icon: Terminal, label: 'Official CLI' },
                  ].map((input) => (
                    <div key={input.label} className="flex items-center gap-2 text-xs text-pl-muted">
                      <input.icon className="h-4 w-4 shrink-0" style={{ color: 'var(--pl-accent-link)' }} />
                      <span>{input.label}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Architectural Verification Preview */}
              <div className="lg:col-span-5">
                <div className="pl-panel overflow-hidden">
                  <div className="flex items-center justify-between border-b border-pl-border bg-pl-subtle px-4 py-2.5">
                    <span className="font-mono text-xs text-pl-muted">prooflayer-pipeline.trace</span>
                    <span className="font-mono text-[11px]" style={{ color: 'var(--pl-accent-link)' }}>
                      ISOLATED WORKER
                    </span>
                  </div>
                  <div className="space-y-3 p-5 font-mono text-xs">
                    <div className="rounded border border-pl-border bg-pl-bg p-3">
                      <p className="text-pl-faint">01 / INPUT &amp; ISOLATION</p>
                      <p className="mt-1 text-pl-text">GitHub SHA / Safe ZIP / CLI / Verified Live URL</p>
                    </div>
                    <div className="rounded border border-pl-border bg-pl-bg p-3">
                      <p className="text-pl-faint">02 / MULTI-ENGINE EXECUTION</p>
                      <p className="mt-1 text-pl-text">Semgrep · Gitleaks · OSV · Trivy · Live TLS &amp; ZAP</p>
                    </div>
                    <div className="rounded border border-pl-border bg-pl-bg p-3">
                      <p className="text-pl-faint">03 / NORMALIZED EVIDENCE &amp; AI</p>
                      <p className="mt-1 text-pl-text">SHA-256 fingerprints · Redacted snippets · Framework fixes</p>
                    </div>
                    <div className="flex items-center justify-between rounded border border-pl-border bg-pl-bg p-3">
                      <div>
                        <p className="text-pl-faint">04 / VERIFIED POSTURE</p>
                        <p className="mt-1 text-pl-text">Fix → Rescan → Verified Fixed</p>
                      </div>
                      <CheckCircle2 className="h-5 w-5" style={{ color: 'var(--pl-sev-resolved-fg)' }} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Core Workflow */}
        <section className="border-b border-pl-border bg-pl-surface/40 py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="font-heading text-2xl font-semibold text-pl-text">
                Built for developers, not security theater
              </h2>
              <p className="mt-2 text-sm text-pl-muted">
                Every finding is grounded in verifiable scanner evidence, deduplicated across scans with stable
                fingerprints, and paired with concrete remediation steps.
              </p>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {[
                {
                  title: 'Source-Code Security Pipeline',
                  body: 'Assesses TypeScript, JavaScript, React, Next.js, Node.js, Express, dependencies, secrets, and Docker/CI configs inside isolated workers without executing uploaded code.',
                },
                {
                  title: 'Authorized Live Assessment',
                  body: 'Validates TLS, HTTP security headers, cookies, redirects, and exposed surfaces with strict SSRF protection, domain ownership verification, and time-bounded DAST authorization.',
                },
                {
                  title: 'Explainable Risk & Remediation',
                  body: 'Separates verified scanner evidence from AI explanations, tracks issue lifecycles across rescans, and produces auditable JSON and PDF reports.',
                },
              ].map((item) => (
                <div key={item.title} className="pl-panel p-6">
                  <h3 className="font-heading text-base font-semibold text-pl-text">{item.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-pl-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}

