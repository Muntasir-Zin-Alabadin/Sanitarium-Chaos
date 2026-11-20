import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { parseApiBaseUrl } from './src/lib/api/base-url';

// Static export (design 3.1). No rewrites, redirects or headers here:
// they are unsupported with `output: 'export'`.
const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

// Design 3.2.3: `next build` fails if NEXT_PUBLIC_API_BASE_URL is missing or not an
// https origin (http only for localhost). A set but invalid value fails in every phase.
// `next typegen` also loads this file in the build phase, so a missing value is only
// fatal for the `build` command itself; dev, typegen and Jest still start without it.
export default function config(phase: string): NextConfig {
  const raw = process.env.NEXT_PUBLIC_API_BASE_URL;
  const isBuildCommand = phase === PHASE_PRODUCTION_BUILD && process.argv.includes('build');
  if (raw !== undefined || isBuildCommand) {
    const result = parseApiBaseUrl(raw);
    if (!result.ok) throw new Error(result.reason);
  }
  return nextConfig;
}
