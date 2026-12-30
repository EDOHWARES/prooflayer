import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        pl: {
          bg: 'var(--pl-bg-primary)',
          surface: 'var(--pl-bg-elevated)',
          subtle: 'var(--pl-bg-subtle)',
          border: 'var(--pl-border)',
          'border-strong': 'var(--pl-border-strong)',
          text: 'var(--pl-text-primary)',
          muted: 'var(--pl-text-secondary)',
          faint: 'var(--pl-text-muted)',
          accent: 'var(--pl-accent)',
          'accent-ink': 'var(--pl-accent-text)',
          'accent-soft': 'var(--pl-accent-subtle)',
        },
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'Inter', 'system-ui', 'sans-serif'],
        heading: ['var(--font-geist)', 'Geist', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'JetBrains Mono', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;

