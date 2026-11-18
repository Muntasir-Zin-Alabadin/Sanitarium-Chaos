// Fails if axios is a dependency of apps/backend in P0 (Req 11.8, design 3.6 status note).
// Three checks:
//   1. axios in any dependency field of the package.json
//   2. an import, require or dynamic import of axios (or a subpath) in src/ or test/
//   3. axios anywhere in the installed dependency tree, direct or transitive,
//      from `pnpm list --filter backend --depth Infinity --json`
//
// Usage: node scripts/checks/check-no-axios.mjs [--root <packageDir>] [--pnpm-list <file.json>]
//   Default root: apps/backend. With --root, check 3 reads the given pnpm list JSON
//   file instead of running pnpm, and is skipped if --pnpm-list is not given.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, byExtension, fail, finish, matchAll, parseArgs, rel, walk } from './lib.mjs';

const DEP_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
  'bundledDependencies',
  'bundleDependencies',
];
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const AXIOS_IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"`]axios(?:\/[^'"`]*)?['"`]/g;

const args = parseArgs();
const root = path.resolve(String(args.root ?? path.join(REPO_ROOT, 'apps', 'backend')));
const violations = [];
const checked = [];

// 1. package.json
const pkgFile = path.join(root, 'package.json');
if (!fs.existsSync(pkgFile)) fail(`${rel(pkgFile)} not found`);
const pkgText = fs.readFileSync(pkgFile, 'utf8');
const pkg = JSON.parse(pkgText);
for (const field of DEP_FIELDS) {
  const deps = pkg[field];
  const names = Array.isArray(deps) ? deps : Object.keys(deps ?? {});
  if (names.includes('axios')) {
    const index = pkgText.search(/"axios"\s*[:,\]]/);
    const line = index >= 0 ? pkgText.slice(0, index).split('\n').length : 0;
    violations.push({
      file: pkgFile,
      line,
      col: 1,
      message: `axios is listed in ${field}; axios is not allowed in apps/backend in P0 (Req 11.8)`,
    });
  }
}
checked.push(rel(pkgFile));

// 2. imports in source
const sourceFiles = ['src', 'test'].flatMap((dir) =>
  walk(path.join(root, dir), byExtension(SOURCE_EXTENSIONS)),
);
for (const file of sourceFiles) {
  violations.push(
    ...matchAll(
      file,
      fs.readFileSync(file, 'utf8'),
      AXIOS_IMPORT,
      (m) => `axios import ${m[0].trim()} is not allowed in apps/backend in P0 (Req 11.8)`,
    ),
  );
}
checked.push(`${sourceFiles.length} source file(s) in src/ and test/`);

// 3. installed dependency tree
let listJson;
let listSource;
if (args['pnpm-list']) {
  listSource = path.resolve(String(args['pnpm-list']));
  listJson = fs.readFileSync(listSource, 'utf8');
} else if (!args.root) {
  listSource = 'pnpm list --filter backend --depth Infinity --json';
  listJson = runPnpm(['list', '--filter', 'backend', '--depth', 'Infinity', '--json']);
}
if (listJson !== undefined) {
  const projects = JSON.parse(listJson);
  if (!Array.isArray(projects) || projects.length === 0) {
    fail(`${listSource} returned no projects`);
  }
  for (const project of projects) {
    for (const chain of findAxios(project, [project.name ?? 'backend'], new Set())) {
      violations.push({
        file: args['pnpm-list'] ? listSource : pkgFile,
        line: 0,
        col: 0,
        message: `axios is in the dependency tree: ${chain.join(' > ')} (Req 11.8)`,
      });
    }
  }
  checked.push(`dependency tree (${listSource})`);
} else {
  checked.push('dependency tree skipped (--root without --pnpm-list)');
}

finish('no-axios', `${rel(root)}: ${checked.join('; ')}`, violations);

/** Depth-first search for axios in a `pnpm list --json` node. Returns name chains. */
function findAxios(node, chain, seen) {
  const chains = [];
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, child] of Object.entries(node[field] ?? {})) {
      const nextChain = [...chain, `${name}@${child?.version ?? '?'}`];
      if (name === 'axios') {
        chains.push(nextChain);
        continue;
      }
      const key = `${name}@${child?.version}`;
      if (child && !seen.has(key)) {
        seen.add(key);
        chains.push(...findAxios(child, nextChain, seen));
      }
    }
  }
  return chains;
}

/** Runs pnpm from the repository root and returns stdout. */
function runPnpm(pnpmArgs) {
  // Under `pnpm run`, npm_execpath points at the pnpm CLI script; otherwise use PATH.
  const execPath = process.env.npm_execpath;
  const viaNode = execPath && /pnpm/i.test(path.basename(execPath)) && /\.c?js$/i.test(execPath);
  const result = viaNode
    ? spawnSync(process.execPath, [execPath, ...pnpmArgs], opts())
    : spawnSync('pnpm', pnpmArgs, { ...opts(), shell: process.platform === 'win32' });
  if (result.error) fail(`could not run pnpm: ${result.error.message}`);
  if (result.status !== 0) fail(`pnpm ${pnpmArgs.join(' ')} failed:\n${result.stderr}`);
  return result.stdout;

  function opts() {
    return { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 };
  }
}
