// Post-build step: writes the hash-based CSP meta tag into every out/**/*.html
// (see scripts/csp.cjs). Runs after `next build` in `pnpm build`, `build:local`, the
// export gate and the e2e journey. Fails when NEXT_PUBLIC_API_BASE_URL is not a valid origin.
//
// Usage: node scripts/apply-csp.cjs
const path = require('node:path');
const { apiOriginFrom, applyCspToDir } = require('./csp.cjs');

const outDir = path.resolve(__dirname, '..', 'out');
try {
  const apiOrigin = apiOriginFrom(process.env.NEXT_PUBLIC_API_BASE_URL);
  const written = applyCspToDir(outDir, apiOrigin);
  for (const { file, inlineScripts } of written) {
    console.log(`csp: ${path.relative(outDir, file)} (${inlineScripts} inline scripts hashed)`);
  }
  console.log(`csp: policy written to ${written.length} HTML files, connect-src ${apiOrigin}`);
} catch (error) {
  console.error(`csp: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
