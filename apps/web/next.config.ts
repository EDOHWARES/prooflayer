import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@prooflayer/shared'],
  poweredByHeader: false,
};

export default nextConfig;

