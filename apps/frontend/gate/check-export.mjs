// Static export gate (design 3.1 "Task-1 gate", gate V-1), extended by tasks 1.17 to 1.19.
//
// 1. Runs `next build` with NEXT_PUBLIC_API_BASE_URL (default https://example.invalid).
// 2. Checks out/index.html, out/help/index.html, out/404.html and inlined Emotion styles.
// 3. Serves out/ with a small node:http static server, loads the pages in headless
//    Chromium with JavaScript enabled and fails on hydration warnings, page errors,
//    a wrong theme background, a missing animation path, or missing client effects.
//    The API origin is never contacted: Playwright either aborts its requests (a
//    sleeping Backend, so the Awakening screen stays) or answers them with fixed,
//    synthetic responses (an awake Backend, so the facility UI mounts).
//
// Usage: pnpm --filter frontend gate:export (locally: gate:export:local)
// Set GATE_SKIP_BUILD=1 to check an existing out/ without rebuilding.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(appDir, 'out');
const API_ORIGIN = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'https://example.invalid';
const EXPECTED_BG = 'rgb(7, 8, 10)';
const EXPECTED_STROKE = 'rgb(0, 245, 160)';
const BAD_CONSOLE = /hydrat|did not match|Minified React error|Text content does not match/i;
const BUILD_WARNING = /⚠|\bwarn(ing)?\b/i;
const TITLE = 'Awakening Facility Telemetry Systems...';
const MESSAGES = [
  'Establishing secure facility connection',
  'Calibrating patient telemetry',
  'Connecting diagnostic systems',
];
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const failures = [];
const passes = [];

function check(condition, label) {
  if (condition) {
    passes.push(label);
    console.log(`PASS  ${label}`);
  } else {
    failures.push(label);
    console.log(`FAIL  ${label}`);
  }
}

// ---------------------------------------------------------------- build
function runBuild() {
  const env = {
    ...process.env,
    NEXT_PUBLIC_API_BASE_URL: API_ORIGIN,
    NEXT_TELEMETRY_DISABLED: '1',
  };
  const nextBin = createRequire(path.join(appDir, 'package.json')).resolve('next/dist/bin/next');
  console.log(`> next build (NEXT_PUBLIC_API_BASE_URL=${env.NEXT_PUBLIC_API_BASE_URL})`);
  const result = spawnSync(process.execPath, [nextBin, 'build'], {
    cwd: appDir,
    env,
    encoding: 'utf8',
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  process.stdout.write(output);
  check(result.status === 0, 'next build exits 0');
  const warnings = output.split(/\r?\n/).filter((line) => BUILD_WARNING.test(line));
  for (const line of warnings) console.log(`      build warning: ${line.trim()}`);
  check(warnings.length === 0, 'next build prints no warnings');
  return result.status === 0;
}

// ---------------------------------------------------------------- files
function checkFiles() {
  for (const rel of ['index.html', 'help/index.html', '404.html']) {
    check(existsSync(path.join(outDir, rel)), `out/${rel} exists`);
  }
  const indexPath = path.join(outDir, 'index.html');
  if (!existsSync(indexPath)) return;
  const html = readFileSync(indexPath, 'utf8');
  check(html.includes('<style data-emotion'), 'out/index.html contains <style data-emotion');
  check(html.includes('data-emotion="mui'), 'Emotion cache key is "mui"');
  check(html.includes(TITLE), 'out/index.html prerenders the Awakening title (Req 21.1)');
}

// ---------------------------------------------------------------- server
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

function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url ?? '/', 'http://localhost');
      const file = await resolveFile(pathname);
      if (file === null) {
        res.writeHead(404, { 'content-type': CONTENT_TYPES['.html'] });
        res.end(await readFile(path.join(outDir, '404.html')));
        return;
      }
      const type = CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': type });
      res.end(await readFile(file));
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ---------------------------------------------------------------- fake API
// Synthetic Session fixture that satisfies the contracts SessionView schema.
const PATIENT_IDS = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
];
const PATIENT_LABELS = ['Authentication / Login', 'Ledger / Transfer', 'Profile / Update'];
const SEED_KEYS = ['AUTH_LOGIN', 'LEDGER_TRANSFER', 'PROFILE_UPDATE'];

function sessionView(created) {
  const now = new Date();
  return {
    sessionId: '44444444-4444-4444-8444-444444444444',
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 24 * 3600 * 1000).toISOString(),
    created,
    patients: PATIENT_IDS.map((id, i) => ({
      id,
      seedKey: SEED_KEYS[i],
      label: PATIENT_LABELS[i],
      method: 'POST',
      route: `/demo/${SEED_KEYS[i].toLowerCase()}`,
      framework: 'nestjs',
      expectedBaseline: { status: 200, contentType: 'application/json', bodyAssertions: [] },
      baselinePayload: { synthetic: true },
      treatment: {
        state: 'VULNERABLE',
        version: 0,
        resetEpoch: 0,
        treatmentTitle: 'Synthetic treatment',
        resolves: 'One synthetic weakness',
      },
    })),
    quota: { executionsRemaining: 300, windowResetsAt: now.toISOString() },
  };
}

/**
 * Routes every request to the API origin. `awake: false` aborts them like a sleeping
 * Backend; `awake: true` answers readiness and POST /sessions. Returns the seen tokens.
 */
async function routeApi(context, { awake }) {
  const tokens = [];
  const sessions = new Set();
  await context.route(`${API_ORIGIN}/**`, async (route) => {
    const request = route.request();
    if (!awake) return route.abort('connectionrefused');
    const origin = request.headers()['origin'] ?? '*';
    const cors = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'Content-Type, X-Session-Token',
      'access-control-expose-headers': 'Retry-After, X-Request-Id',
      vary: 'Origin',
    };
    const { pathname } = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.method() === 'GET' && pathname === '/health/ready') {
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'ready', migrationHead: '0001_init' }),
      });
    }
    if (request.method() === 'POST' && pathname === '/sessions') {
      const token = request.headers()['x-session-token'] ?? '';
      tokens.push(token);
      const created = !sessions.has(token);
      sessions.add(token);
      return route.fulfill({
        status: created ? 201 : 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(sessionView(created)),
      });
    }
    return route.fulfill({ status: 404, headers: cors, body: '' });
  });
  return tokens;
}

// ---------------------------------------------------------------- browser
async function checkPage(context, baseUrl, route, extra) {
  const page = await context.newPage();
  const problems = [];
  page.on('console', (msg) => {
    const url = msg.location().url;
    // The export ships no favicon yet; the browser's automatic request for it is not an app error.
    if (url.endsWith('/favicon.ico')) return;
    // Failed requests to the (deliberately unreachable) API origin are the scenario itself.
    if (url.startsWith(API_ORIGIN)) return;
    if (BAD_CONSOLE.test(msg.text()) || msg.type() === 'error') {
      problems.push(`console.${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));

  const response = await page.goto(`${baseUrl}${route}`, { waitUntil: 'load' });
  check(response?.status() === 200, `${route} responds 200`);

  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check(bg === EXPECTED_BG, `${route} body background is ${EXPECTED_BG} (got ${bg})`);

  if (extra) await extra(page);

  // Give late hydration errors a moment to surface.
  await page.waitForTimeout(500);
  for (const p of problems) console.log(`      ${p}`);
  check(problems.length === 0, `${route} has no hydration warnings, console errors or page errors`);
  await page.close();
}

async function sampleDasharray(page, count, intervalMs) {
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    samples.push(
      await page
        .locator('[data-testid="heartbeat-trace"] path')
        .evaluate((el) => el.getAttribute('stroke-dasharray') ?? ''),
    );
    await page.waitForTimeout(intervalMs);
  }
  return samples;
}

async function checkAwakening(page) {
  const screen = page.getByTestId('awakening-screen');
  check((await screen.count()) === 1, 'Awakening screen is shown while the Backend sleeps');
  const title = (await page.locator('h1').first().textContent()) ?? '';
  check(title === TITLE, `Awakening title is exact ("${title}")`);
  const message = (await page.getByTestId('awakening-message').textContent()) ?? '';
  check(MESSAGES.includes(message), `a rotating Awakening message is shown ("${message}")`);
  const trace = page.locator('[data-testid="heartbeat-trace"] path');
  check((await trace.count()) === 1, 'SVG path element exists');
  const stroke = await trace.evaluate((el) => getComputedStyle(el).stroke);
  check(stroke === EXPECTED_STROKE, `SVG path uses theme healthy color (got ${stroke})`);
  // The prerendered path already has pathLength="1" and stroke-dasharray="0 1", so
  // only a changing dasharray proves Framer Motion is animating on the client.
  const samples = await sampleDasharray(page, 6, 300);
  check(
    new Set(samples).size > 1,
    `Framer Motion animates the SVG path (dasharray samples: ${samples.join(' | ')})`,
  );
  const status = await screen.getAttribute('data-gate-status');
  check(status === 'WAKING' || status === 'CHECKING', `gate is waking (status ${status})`);
  check((await page.getByTestId('facility-shell').count()) === 0, 'facility UI is not mounted');
  // Next.js adds its own assertive route announcer; the app owns exactly one polite region.
  const polite = await page.locator('[aria-live="polite"]').count();
  check(polite === 1, `exactly one polite aria-live region (found ${polite})`);
  check(
    (await page.getByRole('button', { name: 'Retry' }).count()) === 0,
    'no Retry control before the maximum wait',
  );
}

async function checkFacility(page, tokens) {
  const shell = page.getByTestId('facility-shell');
  await shell.waitFor({ timeout: 10_000 }).catch(() => undefined);
  check((await shell.count()) === 1, 'facility UI mounts after the Session is ACTIVE');
  check((await page.getByTestId('patient-card').count()) === 3, 'three Patient cards are listed');
  const restored = (await page.getByTestId('admitted-patient').textContent()) ?? '';
  check(
    restored === `Admitted patient: ${PATIENT_LABELS[1]}`,
    `?patient= restores the admitted Patient ("${restored}")`,
  );
  const legend = (await page.getByTestId('execution-mode-legend').textContent()) ?? '';
  check(
    legend.includes('CONTROLLED IN-PROCESS SIMULATION'),
    'execution-mode legend uses the label map',
  );
  const stored = await page.evaluate(() => window.localStorage.getItem('sanitarium.session.v1'));
  check(TOKEN.test(stored ?? ''), 'Session_Token is stored in localStorage');
  check(
    tokens.length >= 1 && tokens.every((t) => t === stored),
    'X-Session-Token carries the stored token',
  );
  check(!page.url().includes(stored ?? '<none>'), 'the token never appears in the URL');

  await page.getByRole('button', { name: 'Admit' }).first().click();
  const url = new URL(page.url());
  check(
    url.searchParams.get('patient') === PATIENT_IDS[0],
    `Admit mirrors ?patient= (${url.search})`,
  );
  const admitted = (await page.getByTestId('admitted-patient').textContent()) ?? '';
  check(
    admitted === `Admitted patient: ${PATIENT_LABELS[0]}`,
    `Admit selects the Patient ("${admitted}")`,
  );

  await page.reload({ waitUntil: 'load' });
  await page
    .getByTestId('facility-shell')
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  const again = await page.evaluate(() => window.localStorage.getItem('sanitarium.session.v1'));
  check(again === stored && tokens.at(-1) === stored, 'the token survives a reload and is resumed');
  check(
    (await page.getByTestId('session-expired-notice').count()) === 0,
    'no expired-session notice on a resumed Session',
  );
}

async function run() {
  const skipBuild = process.env.GATE_SKIP_BUILD === '1';
  if (!skipBuild && !runBuild()) return;
  checkFiles();
  if (!existsSync(path.join(outDir, 'index.html'))) return;

  const server = await startServer();
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  const browser = await chromium.launch();
  try {
    const asleep = await browser.newContext({ javaScriptEnabled: true });
    await routeApi(asleep, { awake: false });
    await checkPage(asleep, baseUrl, '/', checkAwakening);
    await checkPage(asleep, baseUrl, '/help/', async (page) => {
      const text = (await page.getByTestId('execution-mode-limitation').textContent()) ?? '';
      check(text.includes('are not exercised'), '/help/ shows the execution mode limitation');
      const body = (await page.locator('body').innerText()) ?? '';
      check(!/\breal\b/i.test(body), '/help/ does not use the word "real"');
    });
    await asleep.close();

    const awake = await browser.newContext({ javaScriptEnabled: true });
    const tokens = await routeApi(awake, { awake: true });
    await checkPage(awake, baseUrl, `/?patient=${PATIENT_IDS[1]}`, (page) =>
      checkFacility(page, tokens),
    );
    await awake.close();

    const reduced = await browser.newContext({ reducedMotion: 'reduce' });
    await routeApi(reduced, { awake: false });
    await checkPage(reduced, baseUrl, '/', async (page) => {
      const trace = page.locator('[data-testid="heartbeat-trace"] path');
      check((await trace.count()) === 1, 'reduced motion: SVG path still rendered');
      const samples = await sampleDasharray(page, 4, 300);
      check(
        new Set(samples).size === 1 && samples[0] === '1 1',
        `reduced motion: static, fully drawn trace (dasharray samples: ${samples.join(' | ')})`,
      );
      const list = page.getByTestId('awakening-messages-static');
      const items = await list.locator('li').allTextContents();
      check(
        items.join('|') === MESSAGES.join('|'),
        `reduced motion: the three messages are static text (${items.join(' | ')})`,
      );
      check(
        (await page.getByTestId('awakening-message').count()) === 0,
        'reduced motion: no rotating message',
      );
    });
    await reduced.close();

    const unknown = await browser.newPage();
    const res = await unknown.goto(`${baseUrl}/does-not-exist/`);
    check(res?.status() === 404, 'unknown path is served 404.html with status 404');
    await unknown.close();
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

try {
  await run();
} catch (err) {
  failures.push(`unexpected error: ${err instanceof Error ? err.message : String(err)}`);
  console.error(err);
}

console.log(`\nGate V-1: ${passes.length} passed, ${failures.length} failed`);
if (failures.length > 0) {
  console.log(`Failed checks:\n- ${failures.join('\n- ')}`);
  process.exitCode = 1;
} else {
  console.log('Gate V-1 PASSED');
}
