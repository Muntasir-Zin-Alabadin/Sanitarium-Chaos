// Kiro File Save hook runner (command action). Used by the three hooks in .kiro/hooks/:
//   node scripts/hooks/on-save.mjs <backend|contracts|prisma> [file]
//
// Kiro passes the hook event as JSON on STDIN. Its schema is not documented, so the
// saved file path is searched for defensively. A path given as the 2nd argument
// (after the kind) is used when STDIN has none, for manual testing.
//
// Exit 0: stdout (one short line) is added to the agent's context.
// Exit 1: stderr (failing command plus the last 40 lines of its output, redacted)
// is sent to the agent as a hook error.
// Plain Node ESM, no dependencies.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEBUG_FILE = path.join(REPO_ROOT, 'node_modules', '.cache', 'kiro-hooks', 'last-event.json');
const STDIN_IDLE_MS = 2000;
const TAIL_LINES = 40;

// Same rules as the `matcher` regexes in .kiro/hooks/*.json (defense in depth).
const MATCHERS = {
  backend: /apps[\\/]backend[\\/]src[\\/](?!generated[\\/]).*\.ts$/,
  contracts: /packages[\\/]contracts[\\/](?!dist[\\/]|node_modules[\\/])/,
  prisma: /(^|[\\/])schema\.prisma$/,
};

// Keys that may hold the saved file path, in priority order.
const PATH_KEYS = ['file_path', 'filePath', 'path', 'file', 'files', 'paths', 'uri', 'fsPath'];

// Characters allowed in a path that is interpolated into a shell command line.
const SAFE_PATH = /^[A-Za-z0-9 _\-.:\\/()@+,]+$/;

const SECRET_ENV_NAMES = ['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'GEMINI_API_KEY'];

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) {
      resolve('');
      return;
    }
    const chunks = [];
    let timer;
    const done = () => {
      clearTimeout(timer);
      process.stdin.removeAllListeners();
      process.stdin.pause();
      process.stdin.unref?.();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(done, STDIN_IDLE_MS);
    };
    arm();
    process.stdin.on('data', (chunk) => {
      chunks.push(chunk);
      arm();
    });
    process.stdin.on('end', done);
    process.stdin.on('error', done);
  });
}

function parseJson(text) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return undefined;
  }
}

function firstString(value) {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstString(item);
      if (found) return found;
    }
  }
  if (value && typeof value === 'object') {
    for (const key of ['path', 'fsPath', 'file_path', 'filePath', 'uri']) {
      if (Object.hasOwn(value, key)) {
        const found = firstString(value[key]);
        if (found) return found;
      }
    }
  }
  return undefined;
}

/** Breadth-first search for the first string under one of PATH_KEYS. */
function findPath(root) {
  if (!root || typeof root !== 'object') return undefined;
  const queue = [root];
  const seen = new Set();
  while (queue.length > 0) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (!Array.isArray(node)) {
      for (const key of PATH_KEYS) {
        if (Object.hasOwn(node, key)) {
          const found = firstString(node[key]);
          if (found) return found;
        }
      }
    }
    for (const child of Object.values(node)) {
      if (child && typeof child === 'object') queue.push(child);
    }
  }
  return undefined;
}

function normalizePath(raw) {
  if (!raw) return undefined;
  let value = raw;
  if (/^file:/i.test(value)) {
    try {
      value = fileURLToPath(value);
    } catch {
      value = value.replace(/^file:\/*/i, process.platform === 'win32' ? '' : '/');
      try {
        value = decodeURIComponent(value);
      } catch {
        // keep the undecoded value
      }
    }
  }
  return path.resolve(REPO_ROOT, value);
}

/** Key structure of the event: keys and value types only, never values. */
function shape(value, depth = 0) {
  if (depth > 6) return '...';
  if (Array.isArray(value)) {
    return value.length === 0 ? [] : [shape(value[0], depth + 1), `length ${value.length}`];
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = shape(value[key], depth + 1);
    return out;
  }
  return value === null ? 'null' : typeof value;
}

function writeDebug(kind, stdinText, event, detectedPath) {
  try {
    fs.mkdirSync(path.dirname(DEBUG_FILE), { recursive: true });
    const record = {
      kind,
      stdinBytes: Buffer.byteLength(stdinText),
      stdinIsJson: event !== undefined,
      eventShape: event === undefined ? null : shape(event),
      detectedPath: detectedPath ?? null,
    };
    fs.writeFileSync(DEBUG_FILE, `${JSON.stringify(record, null, 2)}\n`);
  } catch {
    // Debug output is best effort.
  }
}

/** Secret values to redact: from the environment and from apps/backend/.env (never printed). */
function secretValues() {
  const values = new Set();
  for (const name of SECRET_ENV_NAMES) {
    const value = process.env[name];
    if (value && value.length >= 8) values.add(value);
  }
  try {
    const text = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'backend', '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (!m || !SECRET_ENV_NAMES.includes(m[1])) continue;
      const value = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
      if (value.length >= 8) values.add(value);
    }
  } catch {
    // No .env file: nothing extra to redact.
  }
  return [...values];
}

function redact(text) {
  let out = text;
  for (const value of secretValues()) out = out.split(value).join('[REDACTED]');
  return out.replace(/postgres(?:ql)?:\/\/[^\s'"`<>]+/gi, 'postgres://[REDACTED]');
}

function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
}

function run(command) {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd: REPO_ROOT,
      shell: true,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: '0', CI: process.env.CI ?? '1' },
    });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('error', (err) => resolve({ code: 1, output: `${output}\n${err.message}` }));
    child.on('close', (code) => resolve({ code: code ?? 1, output: stripAnsi(output) }));
  });
}

function fail(kind, command, output) {
  const tail = output.trimEnd().split(/\r?\n/).slice(-TAIL_LINES).join('\n');
  process.stderr.write(redact(`${kind} hook FAILED: ${command}\n${tail}\n`));
  process.exit(1);
}

/** Runs commands in order and stops at the first failure. */
async function runAll(kind, commands) {
  const results = [];
  for (const command of commands) {
    const result = await run(command);
    if (result.code !== 0) fail(kind, command, result.output);
    results.push(result.output);
  }
  return results;
}

function jestSummary(output) {
  if (/No tests found/i.test(output)) return 'no related tests';
  const suites = /Test Suites:\s*([^\n]*)/.exec(output)?.[1]?.trim();
  const tests = /Tests:\s*([^\n]*)/.exec(output)?.[1]?.trim();
  if (!suites && !tests) return 'jest summary not found';
  return `jest suites ${suites ?? '?'}; tests ${tests ?? '?'}`;
}

async function main() {
  const [kind, argPath] = process.argv.slice(2);
  if (!Object.hasOwn(MATCHERS, kind)) {
    process.stderr.write(
      'usage: node scripts/hooks/on-save.mjs <backend|contracts|prisma> [file]\n',
    );
    process.exit(2);
  }

  const stdinText = await readStdin();
  const event = stdinText.trim() === '' ? undefined : parseJson(stdinText);
  const filePath = normalizePath(findPath(event) ?? argPath);
  writeDebug(kind, stdinText, event, filePath);

  const matches = Boolean(filePath) && MATCHERS[kind].test(filePath) && SAFE_PATH.test(filePath);
  const label = matches ? path.basename(filePath) : 'no matching file in event';

  if (kind === 'backend') {
    if (!matches) {
      process.stdout.write('backend hook: no matching file in event, skipped\n');
      return;
    }
    const [, jestOut] = await runAll(kind, [
      `pnpm --filter backend exec eslint "${filePath}"`,
      `pnpm --filter backend exec jest --findRelatedTests "${filePath}" --passWithNoTests`,
    ]);
    process.stdout.write(`backend hook OK: eslint clean; ${jestSummary(jestOut)} (${label})\n`);
    return;
  }

  if (kind === 'contracts') {
    const [, testOut] = await runAll(kind, [
      'pnpm --filter @sanitarium/contracts build',
      'pnpm --filter @sanitarium/contracts test',
      'pnpm --filter frontend typecheck',
    ]);
    process.stdout.write(
      `contracts hook OK: build ok; ${jestSummary(testOut)}; frontend typecheck clean (${label})\n`,
    );
    return;
  }

  await runAll(kind, [
    'pnpm --filter backend exec prisma validate',
    'pnpm --filter backend exec prisma format --check',
  ]);
  process.stdout.write(`prisma hook OK: schema valid and formatted (${label})\n`);
}

main().catch((err) => {
  process.stderr.write(redact(`hook runner error: ${err?.message ?? String(err)}\n`));
  process.exit(1);
});
