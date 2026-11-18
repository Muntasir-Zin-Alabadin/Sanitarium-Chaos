// NEXT_PUBLIC_ name check (Req 22.3, design 3.2.3 env table).
// Next.js inlines every NEXT_PUBLIC_* variable into the browser bundle, so the only
// allowed name is NEXT_PUBLIC_API_BASE_URL. Any other name fails; names that look
// like secrets (KEY, SECRET, TOKEN, PASSWORD, DATABASE, URL_UNPOOLED) fail with a
// specific message.
//
// Usage: node scripts/checks/check-next-public.mjs [--root <dir>]
//   Default targets: apps/frontend (source, config, gate), .env.example,
//   render.yaml if present, and .github/workflows/*.yml.
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, finish, matchAll, parseArgs, rel, walk } from './lib.mjs';

const ALLOWED = 'NEXT_PUBLIC_API_BASE_URL';
const NAME = /NEXT_PUBLIC_[A-Z0-9_]+/g;
const SECRET_LOOKING = /KEY|SECRET|TOKEN|PASSWORD|DATABASE|URL_UNPOOLED/;
const EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.yml',
  '.yaml',
  '.md',
];
const accept = (name) => name.startsWith('.env') || EXTENSIONS.some((ext) => name.endsWith(ext));

const args = parseArgs();
let files;
let description;
if (args.root) {
  const root = path.resolve(String(args.root));
  files = walk(root, accept);
  description = `${files.length} file(s) under ${rel(root)}`;
} else {
  const frontend = walk(path.join(REPO_ROOT, 'apps', 'frontend'), accept);
  const workflows = walk(path.join(REPO_ROOT, '.github', 'workflows'), (n) => /\.ya?ml$/.test(n));
  const singles = ['.env.example', 'render.yaml']
    .map((name) => path.join(REPO_ROOT, name))
    .filter((file) => fs.existsSync(file));
  files = [...frontend, ...singles, ...workflows];
  description =
    `${files.length} file(s): apps/frontend (${frontend.length}), ` +
    `${singles.map(rel).join(', ')}, .github/workflows (${workflows.length})`;
}

const violations = files.flatMap((file) =>
  matchAll(file, fs.readFileSync(file, 'utf8'), NAME, (m) => m[0]).filter((v) => {
    const name = v.message;
    if (name === ALLOWED) return false;
    v.message = SECRET_LOOKING.test(name.slice('NEXT_PUBLIC_'.length))
      ? `${name} looks like a secret (KEY|SECRET|TOKEN|PASSWORD|DATABASE|URL_UNPOOLED); NEXT_PUBLIC_ values are shipped to every browser (Req 22.3)`
      : `${name} is not allowed; ${ALLOWED} is the only NEXT_PUBLIC_ variable (Req 22.3)`;
    return true;
  }),
);

finish('next-public', description, violations);
