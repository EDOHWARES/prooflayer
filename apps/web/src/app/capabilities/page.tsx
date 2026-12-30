import React from 'react';
import { PublicFooter } from '@/components/layout/PublicFooter';
import { PublicHeader } from '@/components/layout/PublicHeader';

export const metadata = { title: 'Scanning Capabilities' };

const CAPABILITIES = [
  {
    engine: 'Prooflayer Native JS/TS Analyzer',
    domain: 'Source Code',
    coverage: 'TypeScript, JavaScript, React, Next.js, Node.js, Express, Dockerfiles, GitHub Actions',
    notes: 'Built-in deterministic SAST, secrets, SQLi, XSS, CORS, JWT, and IaC checks.',
  },
  {
    engine: 'Semgrep Adapter',
    domain: 'Static Analysis (SAST)',
    coverage: 'Multi-language semantic security rules',
    notes: 'Executes in worker or isolated scanner container when semgrep is installed.',
  },
  {
    engine: 'Gitleaks Adapter',
    domain: 'Secrets & Credentials',
    coverage: 'API keys, tokens, private keys, high-entropy secrets',
    notes: 'All matched credential values are redacted before storage or AI analysis.',
  },
  {
    engine: 'OSV-Scanner Adapter',
    domain: 'Dependencies (SCA)',
    coverage: 'Lockfiles and package manifests against OSV advisories',
    notes: 'Maps transitive and direct package advisories with fixed-version guidance.',
  },
  {
    engine: 'Trivy Adapter',
    domain: 'Containers & IaC',
    coverage: 'Container definitions, Terraform, YAML, and dependencies',
    notes: 'Reports dependency CVEs and infrastructure misconfigurations.',
  },
  {
    engine: 'Live Passive Inspector + OWASP ZAP',
    domain: 'Live Application',
    coverage: 'TLS/HTTPS, security headers, cookies, redirects, exposed files, controlled DAST',
    notes: 'Protected by SSRF/DNS-rebinding guards, rate limits, ownership checks, and authorization records.',
  },
];

export default function CapabilitiesPage() {
  return (
    <div className="flex min-h-screen flex-col bg-pl-bg text-pl-text">
      <PublicHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-16 sm:px-6 lg:px-8">
        <h1 className="font-heading text-3xl font-semibold text-pl-text">Supported Scanning Capabilities</h1>
        <p className="mt-3 max-w-2xl text-sm text-pl-muted">
          Prooflayer uses pluggable scanner adapters. Each scan records exact scanner version, execution status, and
          evidence without fabricating unverified findings.
        </p>

        <div className="pl-panel mt-10 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-pl-border bg-pl-subtle text-xs uppercase tracking-wider text-pl-faint">
              <tr>
                <th className="px-4 py-3">Engine / Adapter</th>
                <th className="px-4 py-3">Domain</th>
                <th className="px-4 py-3">Coverage</th>
                <th className="px-4 py-3">Execution &amp; Transparency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pl-border">
              {CAPABILITIES.map((cap) => (
                <tr key={cap.engine}>
                  <td className="px-4 py-3.5 font-medium text-pl-text">{cap.engine}</td>
                  <td className="px-4 py-3.5 font-mono text-xs text-pl-muted">{cap.domain}</td>
                  <td className="px-4 py-3.5 text-pl-muted">{cap.coverage}</td>
                  <td className="px-4 py-3.5 text-pl-muted">{cap.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}

