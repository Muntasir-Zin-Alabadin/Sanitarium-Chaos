#!/usr/bin/env node
// Local-stack Playwright journey (task 2.33, design 8.3, Req 32.4 to 32.6, 32.9).
//
// Usage: pnpm e2e:local        (start Docker PostgreSQL first: pnpm db:local:up)
//
// Steps, all without shell env syntax (Windows PowerShell 5 friendly):
//   1. Create a fresh database `sc_e2e_<random>` on the local PostgreSQL 16 and run
//      `prisma migrate deploy` with DATABASE_URL_UNPOOLED pointed at it.
//   2. Build contracts + backend (skip with E2E_SKIP_BACKEND_BUILD=1) and start
//      apps/backend/dist/main.js with a test env: NODE_ENV=development, no GEMINI_API_KEY,
//      EXTERNAL_TESTING_ENABLED=false, DATABASE_DRIVER=pg (plain TCP; the Neon WebSocket
//      adapter cannot reach Docker PostgreSQL), FRONTEND_ORIGIN=http://localhost:<web port>.
//   3. Build the frontend with NEXT_PUBLIC_API_BASE_URL=http://localhost:<api port> and
//      serve apps/frontend/out with a small node:http static server.
//   4. Run the Playwright journey (Chromium) in apps/frontend/e2e.
//   5. Stop the children and drop the database, also on failure or Ctrl+C.
//
// Optional variables (fixed, non-secret test values):
//   E2E_DATABASE_ADMIN_URL  admin URL of a loopback PostgreSQL (default: local Docker, port 15432;
//                           CI: the postgres:16 service on 5432)
//   E2E_PATIENTS            comma-separated Patient labels to run (default: all three)
//   E2E_SKIP_BACKEND_BUILD  1 = use the existing apps/backend/dist
//   PLAYWRIGHT_BROWSERS_PATH  defaults to 0 (Chromium installed inside node_modules)
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const backendDir = path.join(root, 'apps', 'backend');
const frontendDir = path.join(root, 'apps', 'frontend');
const outDir = path.join(frontendDir, 'out');
const backendRequire = createRequire(path.join(backendDir, 'package.json'));
const frontendRequire = createRequire(path.join(frontendDir, 'package.json'));

const DEFAULT_ADMIN_URL = 'postgresql://postgres:postgres@localhost:15432/sanitarium_test';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const READY_TIMEOUT_MS = 60_000;

const children = new Set();
let dropDatabase = async () => {};
let server = null;

function log(message) {
  console.log(`[e2e] ${message}`);
}

/** Admin URL of the throwaway server. Loopback only: the script creates and drops databases. */
function adminUrl() {
  const raw = process.env.E2E_DATABASE_ADMIN_URL?.trim() || DEFAULT_ADMIN_URL;
  const url = new URL(raw);
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !LOOPBACK.has(url.hostname)) {
    throw new Error('E2E_DATABASE_ADMIN_URL must be a postgresql:// URL on localhost');
  }
  return url;
}

/** A free TCP port on this machine. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Runs a command to completion; throws on a non-zero exit. Output is shown as it runs. */
function run(label, command, args, options) {
  log(label);
  // pnpm is a .cmd on Windows and needs a shell; arguments are fixed strings from this file.
  const useShell = process.platform === 'win32' && command === 'pnpm';
  const result = useShell
    ? spawnSync([command, ...args].join(' '), { stdio: 'inherit', shell: true, ...options })
    : spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status})`);
}

async function createDatabase(admin) {
  const { Client } = backendRequire('pg');
  const name = `sc_e2e_${randomBytes(6).toString('hex')}`;
  const withAdmin = async (sql) => {
    const client = new Client({ connectionString: admin.toString() });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };
  // The name is generated above (hex only); identifiers cannot be bound as parameters.
  await withAdmin(`CREATE DATABASE "${name}"`);
  dropDatabase = async () => {
    dropDatabase = async () => {};
    await withAdmin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    log(`dropped database ${name}`);
  };
  const url = new URL(admin.toString());
  url.pathname = `/${name}`;
  log(`created database ${name}`);
  return url.toString();
}

/** Base env for children: inherited, minus every Backend secret, plus the given values. */
function childEnv(extra) {
  const env = { ...process.env };
  for (const key of ['GEMINI_API_KEY', 'DATABASE_URL', 'DATABASE_URL_UNPOOLED']) delete env[key];
  return { ...env, ...extra };
}

async function waitForReady(apiPort, backend) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (backend.exitCode !== null) throw new Error('backend exited before it was ready');
    try {
      const res = await fetch(`http://127.0.0.1:${apiPort}/health/ready`);
      if (res.status === 200) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('backend did not become ready within 60 s');
}

// ---------------------------------------------------------------- static server
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** Maps a URL path to a file in out/ (trailingSlash export: `/help/` is help/index.html). */
async function resolveFile(urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const candidate = path.normalize(path.join(outDir, decoded));
  if (!candidate.startsWith(outDir)) return null;
  const tries = decoded.endsWith('/')
    ? [path.join(candidate, 'index.html')]
    : [candidate, `${candidate}.html`, path.join(candidate, 'index.html')];
  for (const file of tries) {
    try {
      if ((await stat(file)).isFile()) return file;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

function serveOut(port) {
  const instance = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url ?? '/', 'http://localhost');
      const file = await resolveFile(pathname);
      if (file === null) {
        res.writeHead(404, { 'content-type': CONTENT_TYPES['.html'] });
        res.end(await readFile(path.join(outDir, '404.html')));
        return;
      }
      res.writeHead(200, {
        'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      });
      res.end(await readFile(file));
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  // No host: listen on every local address, so `localhost` works over IPv4 and IPv6.
  return new Promise((resolve) => instance.listen(port, () => resolve(instance)));
}

// ---------------------------------------------------------------- cleanup
async function cleanup() {
  for (const child of children) {
    if (child.exitCode === null) child.kill();
  }
  await Promise.all(
    [...children].map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null) return resolve();
          const timer = setTimeout(resolve, 5_000);
          child.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
        }),
    ),
  );
  children.clear();
  if (server !== null) {
    await new Promise((resolve) => server.close(() => resolve()));
    server = null;
  }
  try {
    await dropDatabase();
  } catch (error) {
    console.error(`[e2e] could not drop the database: ${error.message}`);
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    log(`${signal} received, cleaning up`);
    void cleanup().finally(() => process.exit(130));
  });
}

// ---------------------------------------------------------------- main
async function main() {
  const admin = adminUrl();
  const [apiPort, webPort] = [await freePort(), await freePort()];
  const apiOrigin = `http://localhost:${apiPort}`;
  const webOrigin = `http://localhost:${webPort}`;

  const databaseUrl = await createDatabase(admin);
  const prismaCli = backendRequire.resolve('prisma/build/index.js');
  run('prisma migrate deploy', process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: backendDir,
    env: childEnv({ DATABASE_URL_UNPOOLED: databaseUrl }),
  });

  if (process.env.E2E_SKIP_BACKEND_BUILD === '1') {
    if (!existsSync(path.join(backendDir, 'dist', 'main.js'))) {
      throw new Error('E2E_SKIP_BACKEND_BUILD=1 but apps/backend/dist/main.js is missing');
    }
  } else {
    // `prisma generate` (part of the backend build) loads prisma.config.ts, which needs
    // DATABASE_URL_UNPOOLED; point it at the throwaway database.
    run('build contracts and backend', 'pnpm', ['--filter', 'backend...', 'build'], {
      cwd: root,
      env: childEnv({ DATABASE_URL_UNPOOLED: databaseUrl }),
    });
  }

  const nextBin = frontendRequire.resolve('next/dist/bin/next');
  const frontendEnv = childEnv({
    NEXT_PUBLIC_API_BASE_URL: apiOrigin,
    NEXT_TELEMETRY_DISABLED: '1',
  });
  run(
    `build frontend (NEXT_PUBLIC_API_BASE_URL=${apiOrigin})`,
    process.execPath,
    [nextBin, 'build'],
    { cwd: frontendDir, env: frontendEnv },
  );
  // Same post-build step as `pnpm build`: the journey runs under the shipped CSP.
  run(
    'write the CSP meta tags',
    process.execPath,
    [path.join(frontendDir, 'scripts', 'apply-csp.cjs')],
    { cwd: frontendDir, env: frontendEnv },
  );

  log(`starting backend on port ${apiPort}`);
  const backend = spawn(process.execPath, [path.join(backendDir, 'dist', 'main.js')], {
    cwd: backendDir,
    stdio: 'inherit',
    env: childEnv({
      NODE_ENV: 'development',
      PORT: String(apiPort),
      FRONTEND_ORIGIN: webOrigin,
      DATABASE_URL: databaseUrl,
      DATABASE_URL_UNPOOLED: databaseUrl,
      DATABASE_DRIVER: 'pg',
      EXTERNAL_TESTING_ENABLED: 'false',
      LOG_LEVEL: 'warn',
    }),
  });
  children.add(backend);
  await waitForReady(apiPort, backend);
  log('backend ready');

  server = await serveOut(webPort);
  log(`serving apps/frontend/out on ${webOrigin}`);

  const playwrightCli = frontendRequire.resolve('@playwright/test/cli');
  const env = childEnv({ E2E_WEB_URL: webOrigin });
  env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
  log('running Playwright journey');
  const tests = spawn(
    process.execPath,
    [playwrightCli, 'test', '--config', path.join(frontendDir, 'e2e', 'playwright.config.mjs')],
    { cwd: frontendDir, stdio: 'inherit', env },
  );
  children.add(tests);
  const code = await new Promise((resolve) => tests.once('exit', (c) => resolve(c ?? 1)));
  children.delete(tests);
  return code;
}

let exitCode = 1;
try {
  exitCode = await main();
  log(exitCode === 0 ? 'journey PASSED' : `journey FAILED (exit ${exitCode})`);
} catch (error) {
  console.error(`[e2e] ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await cleanup();
}
process.exit(exitCode);
