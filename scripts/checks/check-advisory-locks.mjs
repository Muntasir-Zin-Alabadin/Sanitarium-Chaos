// Fails on session-level PostgreSQL advisory locks (Req 4.4, design 3.3).
// Session-level locks are not reliable through the Neon pooler, so only the
// transaction-level forms pg_advisory_xact_lock( and pg_try_advisory_xact_lock(
// are allowed. Covers TS/JS sources, SQL migrations and Prisma files, comments included.
//
// Usage: node scripts/checks/check-advisory-locks.mjs [--root <dir>]
//   Default roots: apps/ and packages/ (node_modules, dist and build output excluded).
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, byExtension, finish, matchAll, parseArgs, rel, walk } from './lib.mjs';

const EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.sql',
  '.prisma',
];

// pg_advisory_lock(, pg_try_advisory_lock( and their _shared variants. The xact
// forms never match because "xact_" sits between "advisory_" and "lock".
const SESSION_LOCK = /\bpg_(?:try_)?advisory_lock(?:_shared)?\s*\(/gi;

const args = parseArgs();
const roots = args.root
  ? [path.resolve(String(args.root))]
  : [path.join(REPO_ROOT, 'apps'), path.join(REPO_ROOT, 'packages')];

const files = roots.flatMap((root) => walk(root, byExtension(EXTENSIONS)));
const violations = files.flatMap((file) =>
  matchAll(
    file,
    fs.readFileSync(file, 'utf8'),
    SESSION_LOCK,
    (m) =>
      `session-level advisory lock "${m[0]}" is forbidden (Req 4.4); use pg_advisory_xact_lock( or pg_try_advisory_xact_lock(`,
  ),
);

finish(
  'advisory-locks',
  `${files.length} file(s) (${EXTENSIONS.join(' ')}) under ${roots.map(rel).join(', ')}`,
  violations,
);
