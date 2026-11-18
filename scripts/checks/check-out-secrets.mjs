// Post-build check: the static export (apps/frontend/out) must not contain anything
// secret-looking (Req 22.3, design 3.3 and 9). Scans every file in out/.
// Matches are printed redacted. The authoritative check for out/ is this script;
// gitleaks allowlists out/ globally because it is never committed.
//
// Also reports (informational only) the NEXT_PUBLIC_API_BASE_URL value from the
// environment and every distinct http(s) origin found, so a reviewer can confirm the
// configured API origin is the only env-derived one.
//
// Usage: node scripts/checks/check-out-secrets.mjs [--root <dir>]
//   Default root: apps/frontend/out (run `pnpm --filter frontend build` first).
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, fail, finish, matchAll, parseArgs, rel, walk } from './lib.mjs';

const PATTERNS = [
  { name: 'Google/Gemini API key', regex: /AIza[0-9A-Za-z_-]{35}/g },
  {
    name: 'URL with embedded user:password@ credentials',
    regex:
      /[A-Za-z][A-Za-z0-9+.-]{1,20}:\/\/[^\s:/@'"`<>]{1,128}:[^\s/@'"`<>]{1,256}@[^\s/'"`<>]{1,253}/g,
  },
  { name: 'PostgreSQL connection URL', regex: /postgres(?:ql)?:\/\//gi },
  { name: 'DATABASE_URL name', regex: /DATABASE_URL/g },
  { name: 'GEMINI_API_KEY name', regex: /GEMINI_API_KEY/g },
  { name: 'PEM block', regex: /-----BEGIN/g },
  { name: 'sk- style API key', regex: /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{20,}/g },
  {
    name: 'NEXT_PUBLIC_ name other than NEXT_PUBLIC_API_BASE_URL',
    regex: /NEXT_PUBLIC_(?!API_BASE_URL(?![A-Z0-9_]))[A-Z0-9_]+/g,
  },
];
const ORIGIN = /https?:\/\/[A-Za-z0-9.-]+(?::\d+)?/g;

const args = parseArgs();
const root = path.resolve(String(args.root ?? path.join(REPO_ROOT, 'apps', 'frontend', 'out')));
if (!fs.existsSync(root)) {
  fail(`${rel(root)} does not exist; run \`pnpm --filter frontend build\` first`);
}

const files = walk(root, () => true, new Set());
const violations = [];
const origins = new Map();
for (const file of files) {
  // latin1 keeps one character per byte, so binary files are scanned without decode errors.
  const text = fs.readFileSync(file, 'latin1');
  for (const { name, regex } of PATTERNS) {
    violations.push(...matchAll(file, text, regex, (m) => `${name}: ${redact(m[0])}`));
  }
  for (const m of text.matchAll(ORIGIN)) {
    origins.set(m[0], (origins.get(m[0]) ?? 0) + 1);
  }
}

const configured = process.env.NEXT_PUBLIC_API_BASE_URL;
console.log(
  `[out-secrets] NEXT_PUBLIC_API_BASE_URL in this environment: ${configured ?? '(not set)'}`,
);
if (configured) {
  const hits = files.filter((f) => fs.readFileSync(f, 'latin1').includes(configured)).length;
  console.log(`[out-secrets] configured API origin appears in ${hits} file(s)`);
}
const sorted = [...origins.entries()].sort((a, b) => a[0].localeCompare(b[0]));
console.log(`[out-secrets] distinct http(s) origins in out/ (informational): ${sorted.length}`);
for (const [origin, count] of sorted) console.log(`    ${origin} (${count})`);

finish('out-secrets', `${files.length} file(s) under ${rel(root)}`, violations);

/** Keeps the first 6 characters so a reviewer can locate the match without seeing it. */
function redact(value) {
  return value.length <= 8 ? value : `${value.slice(0, 6)}...(${value.length} chars)`;
}
