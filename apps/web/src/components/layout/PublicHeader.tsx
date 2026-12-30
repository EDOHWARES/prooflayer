'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { ProoflayerLogo } from '@/components/brand/ProoflayerLogo';
import { useTheme } from '@/components/providers/ThemeProvider';

const NAV_LINKS = [
  { href: '/features', label: 'Features' },
  { href: '/how-it-works', label: 'How It Works' },
  { href: '/capabilities', label: 'Capabilities' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/docs', label: 'Docs' },
];

export function PublicHeader() {
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-pl-border bg-pl-bg/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center">
          <ProoflayerLogo size="md" />
        </Link>

        <nav className="hidden items-center gap-7 md:flex" aria-label="Main navigation">
          {NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="text-sm text-pl-muted transition-colors hover:text-pl-text"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-3 md:flex">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="rounded-md border border-pl-border p-2 text-pl-muted transition-colors hover:border-pl-border-strong hover:text-pl-text"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <Link href="/login" className="px-3 py-2 text-sm text-pl-muted transition-colors hover:text-pl-text">
            Log in
          </Link>
          <Link href="/signup" className="pl-btn-primary px-4 py-2 text-sm">
            Start scanning
          </Link>
        </div>

        <button
          type="button"
          className="rounded-md border border-pl-border p-2 text-pl-text md:hidden"
          onClick={() => setMobileOpen((v) => !v)}
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-pl-border bg-pl-surface px-4 py-4 md:hidden">
          <div className="flex flex-col gap-3">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="py-1.5 text-sm text-pl-text"
              >
                {item.label}
              </Link>
            ))}
            <div className="mt-2 flex items-center gap-3 border-t border-pl-border pt-3">
              <button
                type="button"
                onClick={toggleTheme}
                className="pl-btn-secondary flex items-center gap-2 px-3 py-2 text-xs"
              >
                {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                {theme === 'dark' ? 'Light' : 'Dark'}
              </button>
              <Link href="/login" className="pl-btn-secondary px-3 py-2 text-xs">
                Log in
              </Link>
              <Link href="/signup" className="pl-btn-primary px-3 py-2 text-xs">
                Start scanning
              </Link>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

