// `prisma migrate deploy` with retries (design 3.2.2, D-7). Runs at the end of the
// Render build command, so a Neon compute that is waking up does not fail the deploy.
//
// - Up to 5 attempts, 3 s apart. Retries only when the output looks like a
//   connection error; any other failure (for example a failing migration) exits at once.
// - Exits with the exit code of the last attempt.
// - Output is printed after each attempt with postgres URLs and the values of
//   DATABASE_URL, DATABASE_URL_UNPOOLED and GEMINI_API_KEY redacted.
//
// Uses the local Prisma CLI through Node (no shell). prisma.config.ts reads
// DATABASE_URL_UNPOOLED. Run from apps/backend: `pnpm db:migrate:retry`.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_ATTEMPTS = 5;
const BACKOFF_MS = 3000;
const CONNECTION_ERROR = /P1001|P1002|ETIMEDOUT|ECONNRESET|Can't reach database server/i;
const SECRET_ENV_NAMES = ['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'GEMINI_API_KEY'];

function prismaCli() {
  const require = createRequire(path.join(BACKEND_DIR, 'package.json'));
  const pkgPath = require.resolve('prisma/package.json');
  const bin = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).bin;
  const rel = typeof bin === 'string' ? bin : bin.prisma;
  return path.join(path.dirname(pkgPath), rel);
}

/** Secret values from the environment and from the local .env (never printed). */
function secretValues() {
  const values = new Set();
  for (const name of SECRET_ENV_NAMES) {
    const value = process.env[name];
    if (value && value.length >= 8) values.add(value);
  }
  try {
    const text = fs.readFileSync(path.join(BACKEND_DIR, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (!m || !SECRET_ENV_NAMES.includes(m[1])) continue;
      const value = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
      if (value.length >= 8) values.add(value);
    }
  } catch {
    // No .env file (Render): only the environment values apply.
  }
  return [...values];
}

function redact(text, secrets = secretValues()) {
  let out = text;
  for (const value of secrets) out = out.split(value).join('[REDACTED]');
  return out.replace(/postgres(?:ql)?:\/\/[^\s'"`<>]+/gi, 'postgres://[REDACTED]');
}

function runOnce(cli) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, 'migrate', 'deploy'], {
      cwd: BACKEND_DIR,
      env: process.env,
      windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('error', (err) => resolve({ code: 1, output: `${output}\n${err.message}` }));
    child.on('close', (code) => resolve({ code: code ?? 1, output }));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const cli = prismaCli();
  const secrets = secretValues();
  let code = 1;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    console.log(`[migrate-retry] attempt ${attempt}/${MAX_ATTEMPTS}: prisma migrate deploy`);
    const result = await runOnce(cli);
    code = result.code;
    process.stdout.write(redact(result.output, secrets));
    if (code === 0) {
      console.log(`[migrate-retry] succeeded on attempt ${attempt}`);
      return 0;
    }
    if (!CONNECTION_ERROR.test(result.output)) {
      console.error(`[migrate-retry] failed with exit code ${code} (not a connection error)`);
      return code;
    }
    if (attempt < MAX_ATTEMPTS) {
      console.error(`[migrate-retry] connection error, retrying in ${BACKOFF_MS / 1000} s`);
      await sleep(BACKOFF_MS);
    }
  }
  console.error(`[migrate-retry] giving up after ${MAX_ATTEMPTS} attempts (exit code ${code})`);
  return code;
}

process.exitCode = await main();
