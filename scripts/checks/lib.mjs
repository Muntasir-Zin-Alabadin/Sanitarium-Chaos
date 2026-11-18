// Shared helpers for the static check scripts in scripts/checks/ (task 0.6).
// Plain Node ESM, no dependencies. Exit codes used by every checker:
//   0 = no violations, 1 = violations found, 2 = usage or runtime error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Directories never scanned. `__fixtures__` holds the self-test samples, which
// contain violations on purpose and are only scanned through --root.
export const DEFAULT_EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  '.next',
  'out',
  'coverage',
  'test-results',
  'playwright-report',
  '.git',
  '__fixtures__',
]);

/** Parses `--name value` and `--flag` arguments. */
export function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      fail(`Unexpected argument: ${arg}`);
    }
    const name = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[name] = true;
    } else {
      args[name] = next;
      i += 1;
    }
  }
  return args;
}

/** Prints a usage or runtime error and exits with code 2. */
export function fail(message) {
  console.error(`error: ${message}`);
  process.exit(2);
}

/**
 * Recursively lists files under `dir` whose name passes `accept(name)`.
 * Skips excluded directory names. Returns absolute paths in a stable order.
 */
export function walk(dir, accept, excludedDirs = DEFAULT_EXCLUDED_DIRS) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!excludedDirs.has(entry.name)) out.push(...walk(full, accept, excludedDirs));
    } else if (entry.isFile() && accept(entry.name, full)) {
      out.push(full);
    }
  }
  return out;
}

/** Returns a filter that accepts files ending in one of `exts` (with the dot). */
export function byExtension(exts) {
  return (name) => exts.some((ext) => name.endsWith(ext));
}

/** 1-based line and column of a character offset. */
export function lineCol(text, index) {
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, col: index - lastNewline };
}

/** Path relative to the repository root with forward slashes, for stable output. */
export function rel(file) {
  return path.relative(REPO_ROOT, file).split(path.sep).join('/');
}

/**
 * Prints the result of a check and exits.
 * `violations` is a list of `{ file, line, col, message }`.
 */
export function finish(checkName, scannedDescription, violations) {
  console.log(`[${checkName}] checked ${scannedDescription}`);
  if (violations.length === 0) {
    console.log(`[${checkName}] OK: 0 violations`);
    process.exit(0);
  }
  for (const v of violations) {
    const where = v.line ? `${rel(v.file)}:${v.line}:${v.col}` : rel(v.file);
    console.error(`  ${where}  ${v.message}`);
  }
  console.error(`[${checkName}] FAILED: ${violations.length} violation(s)`);
  process.exit(1);
}

/** All matches of a global regex in `text` as violations for `file`. */
export function matchAll(file, text, regex, toMessage) {
  const violations = [];
  for (const m of text.matchAll(regex)) {
    const { line, col } = lineCol(text, m.index);
    violations.push({ file, line, col, message: toMessage(m) });
  }
  return violations;
}
