import type { NextConfig } from 'next';

// Static export (design 3.1). No rewrites, redirects or headers here:
// they are unsupported with `output: 'export'`.
const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default nextConfig;
