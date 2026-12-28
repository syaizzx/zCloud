import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  async rewrites() {
    const apiBase = process.env.NODE_ENV === 'development' ? (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000') : undefined;
    if (!apiBase) return [];
    return [
      {
        source: '/api/:path*',
        destination: `${apiBase.replace(/\/$/, '')}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
