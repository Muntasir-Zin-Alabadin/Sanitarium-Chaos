#!/usr/bin/env node
// Runs a pnpm command with the local Docker test database settings (handoff: ports 5432
// and 55432 are blocked locally, so the local DB listens on 15432). Values are fixed,
// non-secret test values and are only set when the caller has not set them already.
// CI does not use this script (it uses port 5432 via ci.yml).
//
// Usage: node scripts/test/with-local-db.mjs <pnpm args...>
//   node scripts/test/with-local-db.mjs db:test:up
//   node scripts/test/with-local-db.mjs test:integration
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('with-local-db: missing pnpm arguments');
  process.exit(2);
}

const env = { ...process.env };
env.TEST_DB_PORT ??= '15432';
env.TEST_DATABASE_URL ??= `postgresql://postgres:postgres@localhost:${env.TEST_DB_PORT}/sanitarium_test`;

// Windows needs a shell to resolve pnpm.cmd. Node warns (DEP0190) when args are passed
// alongside shell: true, so the shell gets one command string. Arguments come from
// package.json scripts only (no user input).
const child =
  process.platform === 'win32'
    ? spawn(['pnpm', ...args].join(' '), { stdio: 'inherit', env, shell: true })
    : spawn('pnpm', args, { stdio: 'inherit', env });
child.on('error', (error) => {
  console.error(`with-local-db: failed to start pnpm: ${error.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
