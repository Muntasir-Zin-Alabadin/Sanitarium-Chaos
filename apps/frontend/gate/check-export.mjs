// Static export gate (design 3.1 "Task-1 gate", gate V-1).
//
// 1. Runs `next build` with NEXT_PUBLIC_API_BASE_URL (default https://example.invalid).
// 2. Checks out/index.html, out/help/index.html, out/404.html and inlined Emotion styles.
// 3. Serves out/ with a small node:http static server, loads the pages in headless
//    Chromium with JavaScript enabled and fails on hydration warnings, page errors,
//    a wrong theme background, a missing animation path, or missing client effects.
//
// Usage: pnpm --filter frontend gate:export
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
const PATIENT_ID = '00000000-0000-4000-8000-000000000000';
const EXPECTED_BG = 'rgb(7, 8, 10)';
const EXPECTED_STROKE = 'rgb(0, 245, 160)';
const BAD_CONSOLE = /hydrat|did not match|Minified React error|Text content does not match/i;
const BUILD_WARNING = /⚠|\bwarn(ing)?\b/i;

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
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL ?? 'https://example.invalid',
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

// ---------------------------------------------------------------- browser
async function checkPage(context, baseUrl, route, extra) {
  const page = await context.newPage();
  const problems = [];
  page.on('console', (msg) => {
    // The export ships no favicon yet; the browser's automatic request for it is not an app error.
    if (msg.location().url.endsWith('/favicon.ico')) return;
    if (BAD_CONSOLE.test(msg.text()) || msg.type() === 'error') {
      problems.push(`console.${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));

  const response = await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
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

async function checkHome(page) {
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
  const storage = page.getByTestId('storage-status');
  await storage
    .filter({ hasText: 'Browser storage ready' })
    .waitFor({ timeout: 5000 })
    .catch(() => undefined);
  const storageText = (await storage.textContent()) ?? '';
  check(
    storageText.startsWith('Browser storage ready'),
    `localStorage effect result rendered ("${storageText}")`,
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
    const context = await browser.newContext({ javaScriptEnabled: true });
    await checkPage(context, baseUrl, '/', async (page) => {
      await checkHome(page);
      const text = await page.getByTestId('patient-query').textContent();
      check(text === 'No patient selected', `/ shows no patient selected ("${text}")`);
    });
    await checkPage(context, baseUrl, `/?patient=${PATIENT_ID}`, async (page) => {
      const echo = page.getByTestId('patient-query');
      await echo
        .filter({ hasText: PATIENT_ID })
        .waitFor({ timeout: 5000 })
        .catch(() => undefined);
      const text = (await echo.textContent()) ?? '';
      check(text.includes(PATIENT_ID), `useSearchParams shows the query value ("${text}")`);
      const storageText = (await page.getByTestId('storage-status').textContent()) ?? '';
      check(
        storageText === 'Browser storage ready: previous visit found',
        `localStorage persists across loads ("${storageText}")`,
      );
    });
    await checkPage(context, baseUrl, '/help/', async (page) => {
      const text = (await page.getByTestId('execution-mode-limitation').textContent()) ?? '';
      check(text.includes('are not exercised'), '/help/ shows the execution mode limitation');
      const body = (await page.locator('body').innerText()) ?? '';
      check(!/\breal\b/i.test(body), '/help/ does not use the word "real"');
    });
    await context.close();

    const reduced = await browser.newContext({ reducedMotion: 'reduce' });
    await checkPage(reduced, baseUrl, '/', async (page) => {
      const trace = page.locator('[data-testid="heartbeat-trace"] path');
      check((await trace.count()) === 1, 'reduced motion: SVG path still rendered');
      const samples = await sampleDasharray(page, 4, 300);
      check(
        new Set(samples).size === 1 && samples[0] === '1 1',
        `reduced motion: static, fully drawn trace (dasharray samples: ${samples.join(' | ')})`,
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
