import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Code2,
  FileArchive,
  GitBranch,
  Globe,
  KeyRound,
  Lock,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicHeader } from '@/components/layout/PublicHeader';

const WAYS_TO_START = [
  { icon: GitBranch, label: 'Connect a GitHub repo', href: '/scans/new' },
  { icon: FileArchive, label: 'Upload a ZIP', href: '/scans/new' },
  { icon: Globe, label: 'Check a live website', href: '/live-targets' },
  { icon: Terminal, label: 'Use the CLI', href: '/docs' },
];

const STEPS = [
  {
    number: '01',
    icon: Search,
    title: 'Connect your app',
    body: 'Add a GitHub repository, upload your code as a ZIP, or enter your website address. No complicated setup.',
  },
  {
    number: '02',
    icon: ClipboardCheck,
    title: 'See what matters',
    body: 'Prooflayer checks your code and your live site, then shows you every issue in plain English — with the evidence behind it.',
  },
  {
    number: '03',
    icon: Wrench,
    title: 'Fix it with confidence',
    body: 'Follow clear, step-by-step guidance, rescan whenever you like, and watch each issue turn into a verified fix.',
  },
];

const WHO_IT_IS_FOR = [
  {
    label: 'For developers',
    title: 'Get answers, not another long security report.',
    body: 'See exactly where a problem is, why it matters, and what to change — so you can fix it and get back to building.',
    cta: 'Start scanning',
    href: '/signup',
  },
  {
    label: 'For founders & product teams',
    title: 'Know your app is safe before your users do.',
    body: 'Get one simple health score for your app and a clear to-do list, without needing a security expert on the team.',
    cta: 'Try it free',
    href: '/signup',
  },
  {
    label: 'For security teams',
    title: 'One clear view across every project.',
    body: 'Track issues over time, verify that fixes really landed, and export evidence-ready reports for your team.',
    cta: 'Explore the platform',
    href: '/features',
  },
];

const CAPABILITIES = [
  {
    icon: Code2,
    title: 'Your code, checked carefully',
    body: 'Catch risky code, accidentally exposed secrets, and outdated packages before they ever reach production.',
    href: '/features',
    linkLabel: 'Explore code scanning',
  },
  {
    icon: Lock,
    title: 'Your live site, checked safely',
    body: 'See if your running website has common weaknesses. We verify you own it first and never test without your permission.',
    href: '/live-targets',
    linkLabel: 'Explore live checks',
  },
  {
    icon: ShieldCheck,
    title: 'Your progress, all in one place',
    body: 'Watch your security score improve, compare scans, and share a clear report whenever you need one.',
    href: '/reports',
    linkLabel: 'Explore reports',
  },
];

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-pl-bg text-pl-text">
      <PublicHeader />

      <main className="flex-1">
        {/* Hero — instantly explains what Prooflayer is */}
        <section className="overflow-hidden border-b border-pl-border">
          <div className="mx-auto max-w-7xl px-4 pb-20 pt-16 sm:px-6 lg:px-8 lg:pb-24 lg:pt-20">
            <div className="grid items-center gap-14 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <div className="inline-flex items-center gap-2 rounded-full border border-pl-border bg-pl-surface px-3.5 py-1.5 text-xs font-medium text-pl-muted">
                  <Sparkles className="h-3.5 w-3.5 text-pl-accent" />
                  Application security, made simple
                </div>

                <h1 className="mt-6 font-heading text-4xl font-semibold leading-[1.1] tracking-tight text-pl-text sm:text-5xl lg:text-[3.5rem]">
                  Find what&apos;s vulnerable.
                  <br />
                  <span className="text-pl-accent">Know exactly how to fix it.</span>
                </h1>

                <p className="mt-6 max-w-xl text-base leading-relaxed text-pl-muted sm:text-lg">
                  Prooflayer checks your code and your live website, explains every issue in plain English, and gives
                  you a clear path to fix it — so you can ship with confidence.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <Link href="/signup" className="pl-btn-primary inline-flex items-center gap-2 px-6 py-3 text-sm">
                    Start for free
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link href="/how-it-works" className="pl-btn-secondary inline-flex items-center gap-2 px-6 py-3 text-sm">
                    See how it works
                  </Link>
                </div>

                <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-pl-faint">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-pl-accent" />
                    No credit card
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-pl-accent" />
                    Set up in minutes
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-pl-accent" />
                    Know what&apos;s vulnerable. Know how to fix it.
                  </span>
                </p>

                <div className="mt-10 border-t border-pl-border pt-6">
                  <p className="text-xs font-medium uppercase tracking-wider text-pl-faint">Start with what you have</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {WAYS_TO_START.map((item) => (
                      <Link
                        key={item.label}
                        href={item.href}
                        className="inline-flex items-center gap-2 rounded-full border border-pl-border bg-pl-surface px-3.5 py-2 text-xs font-medium text-pl-text transition-colors hover:border-pl-border-strong hover:bg-pl-subtle"
                      >
                        <item.icon className="h-3.5 w-3.5 text-pl-accent" />
                        {item.label}
                      </Link>
                    ))}
                  </div>
                </div>
              </div>

              {/* Friendly product preview — shows the outcome, not the plumbing */}
              <div className="lg:col-span-6">
                <div className="pl-panel overflow-hidden shadow-2xl shadow-black/10">
                  <div className="flex items-center justify-between border-b border-pl-border bg-pl-surface px-5 py-3.5">
                    <div className="flex items-center gap-2.5">
                      <div className="flex gap-1.5" aria-hidden="true">
                        <span className="h-2.5 w-2.5 rounded-full bg-pl-border-strong" />
                        <span className="h-2.5 w-2.5 rounded-full bg-pl-border-strong" />
                        <span className="h-2.5 w-2.5 rounded-full bg-pl-border-strong" />
                      </div>
                      <span className="text-xs font-medium text-pl-muted">my-app / Security overview</span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-pl-accent-soft px-2.5 py-1 text-[11px] font-medium text-pl-accent">
                      <span className="h-1.5 w-1.5 rounded-full bg-pl-accent" />
                      Scanned just now
                    </span>
                  </div>

                  <div className="p-5 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-medium text-pl-faint">Your security health</p>
                        <p className="mt-1 font-heading text-2xl font-semibold text-pl-text">Needs a little attention</p>
                      </div>
                      <div className="flex items-baseline gap-1 rounded-lg border border-pl-border bg-pl-subtle px-4 py-2.5">
                        <span className="font-heading text-3xl font-semibold text-pl-accent">82</span>
                        <span className="text-xs text-pl-muted">/ 100</span>
                      </div>
                    </div>

                    <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-pl-subtle">
                      <div className="h-full w-[82%] rounded-full bg-pl-accent" />
                    </div>

                    <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <div className="rounded-lg border border-pl-border bg-pl-bg p-3">
                        <p className="text-xl font-semibold text-pl-text">2</p>
                        <p className="mt-0.5 text-xs text-pl-muted">Issues to fix</p>
                      </div>
                      <div className="rounded-lg border border-pl-border bg-pl-bg p-3">
                        <p className="text-xl font-semibold text-pl-text">3</p>
                        <p className="mt-0.5 text-xs text-pl-muted">Checks passed</p>
                      </div>
                      <div className="col-span-2 rounded-lg border border-pl-border bg-pl-bg p-3 sm:col-span-1">
                        <p className="text-xl font-semibold" style={{ color: 'var(--pl-sev-resolved-fg)' }}>1</p>
                        <p className="mt-0.5 text-xs text-pl-muted">Fixed &amp; verified</p>
                      </div>
                    </div>

                    <div className="mt-5 rounded-lg border border-pl-border bg-pl-bg p-4">
                      <div className="flex items-start gap-3">
                        <div
                          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                          style={{ backgroundColor: 'var(--pl-sev-critical-bg)', color: 'var(--pl-sev-critical-fg)' }}
                        >
                          <KeyRound className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-pl-text">An API key was left in your code</p>
                            <span
                              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                              style={{ backgroundColor: 'var(--pl-sev-critical-bg)', color: 'var(--pl-sev-critical-fg)' }}
                            >
                              High priority
                            </span>
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-pl-muted">
                            Anyone who sees this key could use it to access your account. Move it to a secure setting and
                            replace it with a new one.
                          </p>
                          <div
                            className="mt-3 rounded-md border border-pl-border px-3 py-2 text-xs"
                            style={{ backgroundColor: 'var(--pl-sev-resolved-bg)', color: 'var(--pl-sev-resolved-fg)' }}
                          >
                            <span className="font-medium">How to fix:</span> Remove the key from the file, add it as an
                            environment variable, then rescan to confirm.
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-1.5 text-xs text-pl-muted">
                        <CheckCircle2 className="h-3.5 w-3.5 text-pl-accent" />
                        Every issue comes with evidence and a fix
                      </span>
                      <Link href="/signup" className="text-xs font-medium text-pl-accent hover:underline">
                        Try on your app →
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Plain-English 3-step explanation */}
        <section className="border-b border-pl-border bg-pl-surface py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-pl-accent">How it works</p>
              <h2 className="mt-3 font-heading text-3xl font-semibold tracking-tight text-pl-text sm:text-4xl">
                From &ldquo;is my app safe?&rdquo; to &ldquo;it&apos;s fixed&rdquo; in three steps
              </h2>
              <p className="mt-3 text-base leading-relaxed text-pl-muted">
                No security jargon, no guesswork. Just a clear picture of what needs attention and what to do next.
              </p>
            </div>

            <div className="mt-12 grid gap-6 md:grid-cols-3">
              {STEPS.map((step) => (
                <div key={step.number} className="pl-panel p-6 sm:p-7">
                  <div className="flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-pl-accent-soft text-pl-accent">
                      <step.icon className="h-5 w-5" />
                    </div>
                    <span className="font-mono text-xs text-pl-faint">{step.number}</span>
                  </div>
                  <h3 className="mt-6 font-heading text-lg font-semibold text-pl-text">{step.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-pl-muted">{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* What you actually get — honest, outcome-based benefits */}
        <section className="border-b border-pl-border py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-pl-accent">Why Prooflayer</p>
                <h2 className="mt-3 font-heading text-3xl font-semibold tracking-tight text-pl-text sm:text-4xl">
                  Security you can actually understand and act on
                </h2>
                <p className="mt-4 text-base leading-relaxed text-pl-muted">
                  Most security tools hand you a wall of alerts. Prooflayer turns them into a short, clear to-do list
                  that explains what&apos;s risky, why it matters, and how to resolve it.
                </p>
                <Link href="/features" className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-pl-accent hover:underline">
                  See all features
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
                {[
                  {
                    title: 'One clear score',
                    body: 'A simple 0–100 health score shows where you stand and improves as you fix issues.',
                  },
                  {
                    title: 'Plain-English explanations',
                    body: 'Every finding tells you what could happen and how to fix it, without jargon.',
                  },
                  {
                    title: 'Proof for every fix',
                    body: 'Rescan after a change and see issues move to verified fixed — no guessing.',
                  },
                  {
                    title: 'Works your way',
                    body: 'Use GitHub, a ZIP upload, a live website, or our CLI — pick what fits your workflow.',
                  },
                ].map((benefit) => (
                  <div key={benefit.title} className="pl-panel p-5">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-pl-accent" />
                      <h3 className="font-heading text-sm font-semibold text-pl-text">{benefit.title}</h3>
                    </div>
                    <p className="mt-2.5 text-sm leading-relaxed text-pl-muted">{benefit.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Built for real people, not just security specialists */}
        <section className="border-b border-pl-border bg-pl-surface py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-pl-accent">Made for your team</p>
              <h2 className="mt-3 font-heading text-3xl font-semibold tracking-tight text-pl-text sm:text-4xl">
                Whoever ships the app can keep it safe
              </h2>
            </div>

            <div className="mt-12 grid gap-6 lg:grid-cols-3">
              {WHO_IT_IS_FOR.map((audience) => (
                <div key={audience.label} className="pl-panel flex flex-col p-7">
                  <span className="text-xs font-semibold uppercase tracking-wider text-pl-accent">{audience.label}</span>
                  <h3 className="mt-4 font-heading text-xl font-semibold leading-snug text-pl-text">{audience.title}</h3>
                  <p className="mt-3 flex-1 text-sm leading-relaxed text-pl-muted">{audience.body}</p>
                  <Link href={audience.href} className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-pl-accent hover:underline">
                    {audience.cta}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Capabilities in friendly language */}
        <section className="py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-pl-accent">What we check</p>
              <h2 className="mt-3 font-heading text-3xl font-semibold tracking-tight text-pl-text sm:text-4xl">
                One place for your code, your live site, and your progress
              </h2>
            </div>

            <div className="mt-12 grid gap-6 md:grid-cols-3">
              {CAPABILITIES.map((cap) => (
                <div key={cap.title} className="pl-panel p-7">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-pl-border bg-pl-subtle text-pl-accent">
                    <cap.icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-5 font-heading text-lg font-semibold text-pl-text">{cap.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-pl-muted">{cap.body}</p>
                  <Link href={cap.href} className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-pl-accent hover:underline">
                    {cap.linkLabel}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Final call to action */}
        <section className="border-t border-pl-border bg-pl-surface py-20">
          <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-pl-accent text-pl-accent-ink">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <h2 className="mt-6 font-heading text-3xl font-semibold tracking-tight text-pl-text sm:text-4xl">
              See what&apos;s vulnerable in your app — in minutes
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-pl-muted">
              Start for free with a GitHub repo, a ZIP upload, or a live URL. Get a clear health score, plain-English
              findings, and a step-by-step plan to fix them.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link href="/signup" className="pl-btn-primary inline-flex items-center gap-2 px-6 py-3 text-sm">
                Start for free
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/docs" className="pl-btn-secondary inline-flex items-center gap-2 px-6 py-3 text-sm">
                Read the docs
              </Link>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
