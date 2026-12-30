import React from 'react';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicHeader } from '@/components/layout/PublicHeader';

export const metadata = { title: 'Documentation' };

export default function DocsPage() {
  return (
    <div className="flex min-h-screen flex-col bg-pl-bg text-pl-text">
      <PublicHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-16 sm:px-6 lg:px-8">
        <h1 className="font-heading text-3xl font-semibold text-pl-text">Prooflayer Documentation</h1>
        <p className="mt-3 max-w-2xl text-sm text-pl-muted">
          Quickstart instructions for submitting source code, authenticating the official CLI, and verifying ownership for
          live application security assessments.
        </p>

        <div className="mt-10 space-y-6">
          <section className="pl-panel p-6">
            <h2 className="font-heading text-base font-semibold text-pl-text">1. Official CLI Quickstart</h2>
            <p className="mt-2 text-sm text-pl-muted">
              Generate an API key in Settings → API Keys, then authenticate and trigger cloud scans directly from your
              repository. `.env`, private keys, and vendor directories are excluded automatically.
            </p>
            <pre className="mt-4 overflow-x-auto rounded border border-pl-border bg-pl-bg p-4 font-mono text-xs text-pl-text">
{`prooflayer login --api-url http://localhost:4100 --api-key pl_live_your_key
prooflayer init --create "My Next.js App"
prooflayer scan --wait
prooflayer report <scanId> --format pdf --out security-report.pdf`}
            </pre>
          </section>

          <section className="pl-panel p-6">
            <h2 className="font-heading text-base font-semibold text-pl-text">2. Live Assessment Authorization</h2>
            <p className="mt-2 text-sm text-pl-muted">
              Active dynamic testing requires domain ownership verification via DNS TXT (`_prooflayer.yourdomain.com`) or
              a well-known file (`/.well-known/prooflayer-verify.txt`), plus an explicit non-expired Authorization Record.
              Private networks and loopback destinations are blocked by Prooflayer&apos;s SSRF guard.
            </p>
          </section>

          <section className="pl-panel p-6">
            <h2 className="font-heading text-base font-semibold text-pl-text">3. Optional External Integrations</h2>
            <ul className="mt-3 space-y-2 text-sm text-pl-muted">
              <li>
                <code className="text-pl-text">AI_PROVIDER</code> + <code className="text-pl-text">AI_API_KEY</code>:
                Enables contextual LLM remediation (`openai`, `anthropic`, `gemini`, or `openai-compatible`).
              </li>
              <li>
                <code className="text-pl-text">GITHUB_CLIENT_ID</code> +{' '}
                <code className="text-pl-text">GITHUB_CLIENT_SECRET</code>: Required for private GitHub repository OAuth.
              </li>
              <li>
                <code className="text-pl-text">ZAP_API_URL</code>: Enables controlled OWASP ZAP active DAST on authorized targets.
              </li>
            </ul>
          </section>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}

