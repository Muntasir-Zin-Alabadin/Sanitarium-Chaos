// .env.example coverage check (task 6.2, Req 1.2, 23.1).
// Every environment variable that the Backend or Frontend reads must appear in
// .env.example, and every value there must be a placeholder (no credentials).
//
// Variables read are collected from:
//   - the keys of the Backend env schema (apps/backend/src/config/env.schema.ts,
//     the `z.strictObject({ ... })` block; main.ts validates process.env through it)
//   - direct reads `process.env.NAME`, `process.env['NAME']` and Prisma `env('NAME')`
//     in Backend and Frontend runtime and build files (tests and fixtures excluded)
//
// Placeholder rules for values: no Gemini-style key (AIza...), no URL whose userinfo
// is anything but upper-case placeholders (USER:PASSWORD), no 43-character base64url
// token.
//
// Usage: node scripts/checks/check-env-example.mjs [--root <dir>]
//   --root points at a directory with the same layout as the repository (self-test).
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, fail, finish, parseArgs, walk } from './lib.mjs';

const args = parseArgs();
const root = args.root ? path.resolve(String(args.root)) : REPO_ROOT;

const SCHEMA_FILE = path.join(root, 'apps', 'backend', 'src', 'config', 'env.schema.ts');
const ENV_EXAMPLE = path.join(root, '.env.example');
const CODE_EXT = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const isRuntimeFile = (name) =>
  CODE_EXT.some((ext) => name.endsWith(ext)) &&
  !/\.(test|spec|fixture)\.[cm]?[jt]sx?$/.test(name) &&
  !name.endsWith('.d.ts');

// Runtime and build sources only. Local tooling (gate, e2e, with-local-env) and tests
// read their own variables and are not part of the deployed apps.
const SOURCE_DIRS = [
  ['apps', 'backend', 'src'],
  ['apps', 'backend', 'scripts'],
  ['apps', 'frontend', 'src'],
];
const SOURCE_FILES = [
  ['apps', 'backend', 'prisma.config.ts'],
  ['apps', 'frontend', 'next.config.ts'],
  ['apps', 'frontend', 'scripts', 'apply-csp.cjs'],
  ['apps', 'frontend', 'scripts', 'csp.cjs'],
];
const READ_PATTERNS = [
  /process\.env\.([A-Z][A-Z0-9_]*)/g,
  /process\.env\[\s*['"]([A-Z][A-Z0-9_]*)['"]\s*\]/g,
  /\benv\(\s*['"]([A-Z][A-Z0-9_]*)['"]\s*\)/g,
];

if (!fs.existsSync(SCHEMA_FILE)) fail(`backend env schema not found: ${SCHEMA_FILE}`);
if (!fs.existsSync(ENV_EXAMPLE)) fail(`.env.example not found: ${ENV_EXAMPLE}`);

/** name -> first file that reads it */
const required = new Map();
for (const name of schemaKeys(fs.readFileSync(SCHEMA_FILE, 'utf8'))) {
  required.set(name, SCHEMA_FILE);
}
const sources = [
  ...SOURCE_DIRS.flatMap((parts) =>
    walk(path.join(root, ...parts), isRuntimeFile).filter((f) => !/[\\/]generated[\\/]/.test(f)),
  ),
  ...SOURCE_FILES.map((parts) => path.join(root, ...parts)).filter((f) => fs.existsSync(f)),
];
for (const file of sources) {
  const text = fs.readFileSync(file, 'utf8');
  for (const re of READ_PATTERNS) {
    for (const m of text.matchAll(re)) if (!required.has(m[1])) required.set(m[1], file);
  }
}

const exampleText = fs.readFileSync(ENV_EXAMPLE, 'utf8');
const example = new Map();
exampleText.split(/\r?\n/).forEach((line, i) => {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
  if (m) example.set(m[1], { value: m[2].trim(), line: i + 1 });
});

const violations = [];
for (const [name, file] of [...required].sort(([a], [b]) => a.localeCompare(b))) {
  if (!example.has(name)) {
    violations.push({
      file: ENV_EXAMPLE,
      message: `${name} is read by ${path.relative(root, file).split(path.sep).join('/')} but missing from .env.example (Req 1.2)`,
    });
  }
}
for (const [name, { value, line }] of example) {
  const problem = nonPlaceholder(value);
  if (problem) {
    violations.push({
      file: ENV_EXAMPLE,
      line,
      col: 1,
      message: `${name} value is not a placeholder (${problem}); .env.example holds placeholders only`,
    });
  }
}

finish(
  'env-example',
  `${required.size} variable(s) read by ${sources.length + 1} file(s) against ${example.size} .env.example entr(ies)`,
  violations,
);

/** Top-level keys of the `z.strictObject({ ... })` block in the env schema. */
function schemaKeys(text) {
  const start = text.indexOf('z.strictObject({');
  if (start < 0) fail('env schema: `z.strictObject({` block not found');
  let depth = 0;
  let end = -1;
  for (let i = text.indexOf('{', start); i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) fail('env schema: unterminated `z.strictObject({` block');
  const keys = [...text.slice(start, end).matchAll(/^ {2}([A-Z][A-Z0-9_]*)\s*:/gm)].map(
    (m) => m[1],
  );
  if (keys.length === 0) fail('env schema: no variable keys found (refusing a vacuous pass)');
  return keys;
}

/** Reason the value is not a placeholder, or null. Never returns the value itself. */
function nonPlaceholder(rawValue) {
  const value = rawValue.replace(/^(['"])(.*)\1$/, '$2');
  if (/AIza[0-9A-Za-z_-]{10,}/.test(value)) return 'looks like a Gemini API key';
  const userinfo = /:\/\/([^/@\s]*)@/.exec(value);
  if (userinfo && !/^[A-Z_]+(:[A-Z_]+)?$/.test(userinfo[1])) {
    return 'URL carries credentials; use USER:PASSWORD';
  }
  if (/(^|[^A-Za-z0-9_-])[A-Za-z0-9_-]{43}([^A-Za-z0-9_-]|$)/.test(value)) {
    return 'looks like a 43-character token';
  }
  return null;
}
