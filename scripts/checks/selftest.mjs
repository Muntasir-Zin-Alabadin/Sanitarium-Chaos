// Self-test for the static check scripts (task 0.6).
// Runs every checker against scripts/checks/__fixtures__/<check>/{bad,good}:
//   bad  must exit 1 with exactly the expected number of violations
//   good must exit 0
// The bad sample for out-secrets is generated at runtime in node_modules/.cache, so
// no secret-looking string is committed (keeps gitleaks quiet without an allowlist).
//
// Usage: node scripts/checks/selftest.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './lib.mjs';

const CHECKS_DIR = path.join(REPO_ROOT, 'scripts', 'checks');
const FIXTURES = path.join(CHECKS_DIR, '__fixtures__');
const TMP = path.join(REPO_ROOT, 'node_modules', '.cache', 'sanitarium-checks-selftest');

const generatedOutBad = writeGeneratedOutSecrets();
const generatedEnvBad = writeGeneratedEnvExample();

const cases = [
  { script: 'check-advisory-locks.mjs', fixture: 'advisory-locks', bad: 4 },
  {
    script: 'check-no-axios.mjs',
    fixture: 'no-axios',
    bad: 4,
    extraArgs: (dir) => ['--pnpm-list', path.join(dir, 'pnpm-list.json')],
  },
  { script: 'check-next-public.mjs', fixture: 'next-public', bad: 5 },
  { script: 'check-ui-strings.mjs', fixture: 'ui-strings', bad: 4 },
  { script: 'check-out-secrets.mjs', fixture: 'out-secrets', bad: 8, badDir: generatedOutBad },
  { script: 'check-env-example.mjs', fixture: 'env-example', bad: 4, badDir: generatedEnvBad },
];

let failures = 0;
try {
  for (const c of cases) {
    const badDir = c.badDir ?? path.join(FIXTURES, c.fixture, 'bad');
    const goodDir = path.join(FIXTURES, c.fixture, 'good');
    expect(c, 'bad', badDir, 1, c.bad);
    expect(c, 'good', goodDir, 0, 0);
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`[selftest] FAILED: ${failures} case(s)`);
  process.exit(1);
}
console.log(`[selftest] OK: ${cases.length * 2} case(s) passed`);

function expect(c, kind, dir, wantStatus, wantViolations) {
  const args = [path.join(CHECKS_DIR, c.script), '--root', dir, ...(c.extraArgs?.(dir) ?? [])];
  // Do not leak the CI value into the fixture run; out-secrets only reports it.
  const env = { ...process.env };
  delete env.NEXT_PUBLIC_API_BASE_URL;
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', env });
  const output = `${result.stdout}${result.stderr}`;
  const reported = Number(/(\d+) violation/.exec(output)?.[1] ?? NaN);
  const ok = result.status === wantStatus && reported === wantViolations;
  const label = `${c.fixture}/${kind}`;
  if (ok) {
    console.log(`[selftest] PASS ${label}: exit ${result.status}, ${reported} violation(s)`);
  } else {
    failures += 1;
    console.error(
      `[selftest] FAIL ${label}: expected exit ${wantStatus} with ${wantViolations} violation(s), ` +
        `got exit ${result.status} with ${reported}\n${indent(output)}`,
    );
  }
}

/** Writes one line per out-secrets pattern (8 total), assembled so no literal is committed. */
function writeGeneratedOutSecrets() {
  const dir = path.join(TMP, 'out-secrets-bad');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, '_next', 'static', 'chunks'), { recursive: true });
  const fake = (n) => 'Fx0'.repeat(Math.ceil(n / 3)).slice(0, n);
  const lines = [
    `const k = "${'AI' + 'za'}${fake(35)}";`,
    `const u = "${['https:', '//', 'fixture', ':', 'not-a-password', '@', 'db.example.invalid'].join('')}";`,
    `const p = "${'postgres' + 'ql:'}//db.example.invalid/app";`,
    `const d = "${'DATABASE' + '_URL'}";`,
    `const g = "${'GEMINI' + '_API_KEY'}";`,
    `const pem = "${'-----' + 'BEGIN'} FIXTURE-----";`,
    `const s = "${'s' + 'k-'}${fake(24)}";`,
    `const n = "${'NEXT_PUBLIC' + '_FIXTURE_SECRET'}";`,
  ];
  fs.writeFileSync(path.join(dir, '_next', 'static', 'chunks', 'bad.js'), `${lines.join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>fixture</title>\n');
  return dir;
}

/**
 * Repository-shaped sample for env-example with 4 violations: two variables read but not
 * listed (schema key, process.env read) and two non-placeholder values (key, URL userinfo).
 * Assembled at runtime so no secret-looking literal is committed.
 */
function writeGeneratedEnvExample() {
  const dir = path.join(TMP, 'env-example-bad');
  fs.rmSync(dir, { recursive: true, force: true });
  const schemaDir = path.join(dir, 'apps', 'backend', 'src', 'config');
  const frontendDir = path.join(dir, 'apps', 'frontend', 'src');
  fs.mkdirSync(schemaDir, { recursive: true });
  fs.mkdirSync(frontendDir, { recursive: true });
  fs.writeFileSync(
    path.join(schemaDir, 'env.schema.ts'),
    [
      'const envObject = z.strictObject({',
      "  DATABASE_URL: databaseUrl('DATABASE_URL'),",
      '  GEMINI_API_KEY: z.string().optional(),',
      "  MISSING_FROM_SCHEMA: z.string().default('x'),",
      '});',
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(frontendDir, 'read.ts'),
    'export const v = process.env.MISSING_FROM_CODE;\n',
  );
  const fake = (n) => 'Fx0'.repeat(Math.ceil(n / 3)).slice(0, n);
  fs.writeFileSync(
    path.join(dir, '.env.example'),
    [
      `DATABASE_URL=${['postgresql:', '//', 'fixture', ':', 'not-a-password', '@', 'db.example.invalid/app'].join('')}`,
      `GEMINI_API_KEY=${'AI' + 'za'}${fake(35)}`,
      '',
    ].join('\n'),
  );
  return dir;
}

function indent(text) {
  return text
    .trimEnd()
    .split('\n')
    .map((l) => `    ${l}`)
    .join('\n');
}
