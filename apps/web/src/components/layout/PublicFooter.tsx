import React from 'react';
import Link from 'next/link';
import { ProoflayerLogo } from '@/components/brand/ProoflayerLogo';

export function PublicFooter() {
  return (
    <footer className="border-t border-pl-border bg-pl-bg">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-8 md:grid-cols-4">
          <div className="md:col-span-2">
            <ProoflayerLogo size="sm" />
            <p className="mt-3 max-w-sm text-sm text-pl-muted">
              Know what&apos;s vulnerable. Know how to fix it. Application security intelligence for modern developers.
            </p>
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-pl-faint">Platform</h3>
            <ul className="mt-3 space-y-2 text-sm text-pl-muted">
              <li><Link href="/features" className="hover:text-pl-text">Features</Link></li>
              <li><Link href="/how-it-works" className="hover:text-pl-text">How It Works</Link></li>
              <li><Link href="/capabilities" className="hover:text-pl-text">Scanning Capabilities</Link></li>
              <li><Link href="/pricing" className="hover:text-pl-text">Pricing</Link></li>
            </ul>
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-pl-faint">Developers</h3>
            <ul className="mt-3 space-y-2 text-sm text-pl-muted">
              <li><Link href="/docs" className="hover:text-pl-text">Documentation</Link></li>
              <li><Link href="/login" className="hover:text-pl-text">Console Login</Link></li>
              <li><Link href="/signup" className="hover:text-pl-text">Create Account</Link></li>
            </ul>
          </div>
        </div>
        <div className="mt-10 flex flex-col items-start justify-between gap-4 border-t border-pl-border pt-6 text-xs text-pl-faint sm:flex-row sm:items-center">
          <span>Prooflayer Security Platform</span>
          <span>Evidence-grounded static &amp; authorized live assessments</span>
        </div>
      </div>
    </footer>
  );
}

