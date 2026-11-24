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
// 4. Task 1.20 (gate V-8): runs the CSP post-build step after the build, checks every page
//    has the hash-based CSP meta (all inline scripts allowed by hash, no 'unsafe-inline'
//    for scripts), serves the render.yaml Static Site headers (frame-ancestors), requires
//    zero CSP violations on every page and proves the policy blocks an injected script.
//
// Usage: pnpm --filter frontend gate:export (locally: gate:export:local)
// Set GATE_SKIP_BUILD=1 to check an existing out/ without rebuilding.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from '@playwright/test';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(appDir, 'out');
const API_ORIGIN = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'https://example.invalid';
// STERILE `room` and the shared `healthy` and `flatline` roles (design 4.3.6).
const EXPECTED_BG = 'rgb(215, 218, 210)';
const EXPECTED_STROKE = 'rgb(61, 245, 154)';
const EXPECTED_FLATLINE = 'rgb(255, 90, 102)';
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
  if (result.status !== 0) return false;
  // Same post-build step as `pnpm build` (task 1.20): hash-based CSP meta in every page.
  const csp = spawnSync(process.execPath, [path.join(appDir, 'scripts', 'apply-csp.cjs')], {
    cwd: appDir,
    env,
    encoding: 'utf8',
  });
  process.stdout.write(`${csp.stdout ?? ''}${csp.stderr ?? ''}`);
  check(csp.status === 0, 'CSP post-build step exits 0');
  return csp.status === 0;
}

// ---------------------------------------------------------------- CSP (task 1.20, V-8)
const CSP_META = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"\s*\/?>/gi;
const SCRIPT_TAG = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
// The static server sends the Static Site headers declared in render.yaml, as Render does.
const RENDER_HEADERS = staticSiteHeaders();

/** `headers` of the `sanitarium-web` service in render.yaml (paths are all `/*`). */
function staticSiteHeaders() {
  const yaml = readFileSync(path.join(appDir, '..', '..', 'render.yaml'), 'utf8');
  const section = yaml.slice(yaml.indexOf('name: sanitarium-web'));
  const headers = {};
  const entry = /- path: (\S+)\s+name: (\S+)\s+value: (.+)/g;
  for (const m of section.matchAll(entry)) {
    headers[m[2].toLowerCase()] = m[3].trim().replace(/^"(.*)"$/, '$1');
  }
  return headers;
}

/** Directive name to its source list, from a serialized policy. */
function parsePolicy(policy) {
  const directives = new Map();
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) directives.set(name.toLowerCase(), sources);
  }
  return directives;
}

/** Independent recomputation of the hash the browser checks (text with LF line ends). */
function sha256Source(text) {
  const normalized = text.replace(/\r\n?/g, '\n');
  return `'sha256-${createHash('sha256').update(normalized, 'utf8').digest('base64')}'`;
}

function checkCspMeta(rel) {
  const html = readFileSync(path.join(outDir, rel), 'utf8');
  const metas = [...html.matchAll(CSP_META)];
  check(metas.length === 1, `out/${rel} has exactly one CSP meta tag (found ${metas.length})`);
  if (metas.length !== 1) return;
  const firstScript = html.search(/<script\b/i);
  check(
    firstScript === -1 || metas[0].index < firstScript,
    `out/${rel}: the CSP meta comes before every script`,
  );
  const policy = parsePolicy(metas[0][1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
  const sources = (name) => policy.get(name) ?? [];
  const same = (name, expected) =>
    sources(name).length === expected.length && expected.every((s) => sources(name).includes(s));
  check(same('default-src', ["'self'"]), `out/${rel}: default-src 'self'`);
  check(
    same('connect-src', ["'self'", API_ORIGIN]),
    `out/${rel}: connect-src 'self' ${API_ORIGIN} (got ${sources('connect-src').join(' ')})`,
  );
  check(same('img-src', ["'self'", 'data:']), `out/${rel}: img-src 'self' data:`);
  check(same('style-src', ["'self'", "'unsafe-inline'"]), `out/${rel}: style-src as specified`);
  check(same('base-uri', ["'self'"]), `out/${rel}: base-uri 'self'`);
  check(same('form-action', ["'self'"]), `out/${rel}: form-action 'self'`);
  check(same('object-src', ["'none'"]), `out/${rel}: object-src 'none'`);
  const script = sources('script-src');
  check(
    script[0] === "'self'" &&
      script.slice(1).every((s) => /^'sha256-[A-Za-z0-9+/]+={0,2}'$/.test(s)),
    `out/${rel}: script-src is 'self' plus hashes only (no 'unsafe-inline' or 'unsafe-eval')`,
  );
  const inline = [...html.matchAll(SCRIPT_TAG)].filter((m) => !/\bsrc\s*=/i.test(m[1]));
  const missing = inline.filter((m) => !script.includes(sha256Source(m[2])));
  check(
    inline.length > 0 && missing.length === 0,
    `out/${rel}: all ${inline.length} inline scripts are allowed by hash (${missing.length} missing)`,
  );
}

/** Collects securitypolicyviolation events; init scripts are not subject to the page CSP. */
async function recordCspViolations(context) {
  await context.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations.push(`${event.effectiveDirective} blocked ${event.blockedURI}`);
    });
  });
}

const cspViolations = (page) => page.evaluate(() => window.__cspViolations ?? []);

// ---------------------------------------------------------------- files
function checkFiles() {
  for (const rel of ['index.html', 'help/index.html', '404.html']) {
    check(existsSync(path.join(outDir, rel)), `out/${rel} exists`);
    if (existsSync(path.join(outDir, rel))) checkCspMeta(rel);
  }
  check(
    (RENDER_HEADERS['content-security-policy'] ?? '').includes("frame-ancestors 'none'"),
    "render.yaml sends a CSP header with frame-ancestors 'none'",
  );
  check(RENDER_HEADERS['x-content-type-options'] === 'nosniff', 'render.yaml keeps nosniff');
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
        res.writeHead(404, { ...RENDER_HEADERS, 'content-type': CONTENT_TYPES['.html'] });
        res.end(await readFile(path.join(outDir, '404.html')));
        return;
      }
      const type = CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream';
      res.writeHead(200, { ...RENDER_HEADERS, 'content-type': type });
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

// Synthetic completed Examination (task 2.27): baseline, a primary flatline, a valid
// rejection and one planned test that did not run. Bodies hold markup on purpose so the
// gate can check that they render as text.
const EXAM_ID = '55555555-5555-4555-8555-555555555555';
const TC_IDS = [
  '66666666-6666-4666-8666-666666666661',
  '66666666-6666-4666-8666-666666666662',
  '66666666-6666-4666-8666-666666666663',
];
const RESULT_IDS = [
  '77777777-7777-4777-8777-777777777770',
  '77777777-7777-4777-8777-777777777771',
  '77777777-7777-4777-8777-777777777772',
];
const FINDING_IDS = [
  '88888888-8888-4888-8888-888888888881',
  '88888888-8888-4888-8888-888888888882',
];
const UNTRUSTED_BODY = '<img src=x onerror=alert(1)>';

function syntheticResult(i, testCaseId, status, flatline, at) {
  return {
    id: RESULT_IDS[i],
    examinationId: EXAM_ID,
    testCaseId,
    kind: testCaseId === null ? 'BASELINE' : 'ADVERSARIAL',
    status,
    body: flatline ? UNTRUSTED_BODY : '{"ok":true}',
    bodyTruncated: false,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    latencyMs: 0.04,
    flatline,
    stackTrace: flatline ? 'Error: synthetic fault\n    at SyntheticService.run' : null,
    meta: {
      executorKind: 'DEMO_LAB',
      executionMode: 'DIRECT_SERVICE_INVOCATION',
      matchedVulnerabilityId: null,
      treatmentState: 'VULNERABLE',
      treatmentVersion: 0,
      resetEpoch: 0,
    },
    createdAt: at,
  };
}

function examinationView(patientId) {
  const at = new Date().toISOString();
  const reject = { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 };
  const testCase = (i, name, category) => ({
    id: TC_IDS[i],
    ordinal: i + 1,
    name,
    category,
    payload: { synthetic: i },
    purpose: 'Synthetic purpose',
    securityConcern: 'Synthetic concern',
    expectedOutcome: reject,
    source: 'DETERMINISTIC_FALLBACK',
  });
  const finding = (i, failureClass, status, isPrimary) => ({
    id: FINDING_IDS[i],
    examinationId: EXAM_ID,
    testCaseId: TC_IDS[i],
    resultId: RESULT_IDS[i + 1],
    failureClass,
    ruleId: isPrimary ? 'C2' : 'C1',
    severity: isPrimary ? 'HIGH' : 'INFO',
    confidence: 'HIGH',
    justification: 'Synthetic justification',
    expected: reject,
    actual: { status, bodyExcerpt: '<script>alert(1)</script>' },
    deterministicObservation: 'Synthetic observation',
    isPrimary,
    resetEpoch: 0,
    beforeReset: false,
  });
  return {
    id: EXAM_ID,
    patientId,
    status: 'COMPLETED',
    resetEpoch: 0,
    startedAt: at,
    finishedAt: at,
    generation: {
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'NOT_CONFIGURED',
      discards: [],
    },
    plannedCount: 3,
    executedCount: 2,
    notExecutedCount: 1,
    baseline: syntheticResult(0, null, 200, false, at),
    testCases: [
      testCase(0, 'Synthetic negative value', 'NEGATIVE_VALUE'),
      testCase(1, 'Synthetic missing field', 'MISSING_REQUIRED'),
      testCase(2, 'Synthetic oversized input', 'OVERSIZED_INPUT'),
    ],
    results: [
      syntheticResult(1, TC_IDS[0], 500, true, at),
      syntheticResult(2, TC_IDS[1], 400, false, at),
    ],
    findings: [
      finding(0, 'UNEXPECTED_CRASH', 500, true),
      finding(1, 'VALID_REJECTION', 400, false),
    ],
  };
}

// Task 4.11: the same synthetic Examination as a MIXED set (AI items with untrusted notes,
// two discarded AI items) and an AI-generated Autopsy, so the AI-labeled surfaces get an
// axe scan without any Gemini call.
const AI_NOTE = 'Synthetic model note <b>untrusted</b>';

function aiExaminationView(patientId) {
  const view = examinationView(patientId);
  return {
    ...view,
    generation: {
      source: 'MIXED',
      discards: [
        { ordinal: 2, reason: 'unknown_property' },
        { ordinal: 5, reason: 'payload_too_large' },
      ],
    },
    testCases: view.testCases.map((t, i) =>
      i < 2 ? { ...t, source: 'AI_GENERATED', aiNote: AI_NOTE } : t,
    ),
  };
}

function aiAutopsyView(findingId) {
  const view = autopsyView(findingId);
  return { ...view, report: { ...view.report, source: 'AI_GENERATED', fallbackReason: null } };
}

const RECOVERY_RETRY_AFTER_S = 2;

/** Task 3.14: the same synthetic Examination as RUNNING (a 202 snapshot) or stopped. */
function examinationWithStatus(patientId, status, abortReason) {
  const view = examinationView(patientId);
  if (status === 'RUNNING') {
    const running = { ...view, status };
    delete running.finishedAt;
    return running;
  }
  return { ...view, status, abortReason };
}

// Synthetic Autopsy and Verify Cure responses (task 2.30). Report text holds markup on
// purpose so the gate can check that it renders as text.
const AUTOPSY_ID = '99999999-9999-4999-8999-999999999991';
const ATTEMPT_ID_PREFIX = '99999999-9999-4999-8999-0000000000';
const CODE_BEFORE = 'transfer(dto) { return this.ledger.move(dto.amount); }';
const CODE_AFTER = 'transfer(dto) { if (dto.amount < 1) throw new BadRequestException(); }';

function treatmentView(state) {
  return {
    state: state.state,
    version: state.version,
    resetEpoch: state.resetEpoch,
    treatmentTitle: 'Synthetic treatment',
    resolves: 'One synthetic weakness',
  };
}

function autopsyView(findingId) {
  return {
    id: AUTOPSY_ID,
    findingId,
    createdAt: new Date().toISOString(),
    report: {
      probableRootCause: 'Synthetic root cause <img src=x onerror=alert(3)>',
      evidence: ['Synthetic evidence line'],
      interpretation: 'Synthetic interpretation <script>alert(4)</script>',
      severity: 'HIGH',
      confidence: 'HIGH',
      remediation: 'Synthetic remediation',
      codeExample: { before: CODE_BEFORE, after: CODE_AFTER, isExactPatch: true },
      forensicCommentary: 'Synthetic commentary',
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'NOT_CONFIGURED',
    },
  };
}

function verificationView(index, findingId, state) {
  const at = new Date().toISOString();
  const pass = state.state === 'TREATED';
  const exam = examinationView(PATIENT_IDS[0]);
  const meta = {
    executorKind: 'DEMO_LAB',
    executionMode: 'DIRECT_SERVICE_INVOCATION',
    matchedVulnerabilityId: null,
    treatmentState: state.state,
    treatmentVersion: state.version,
    resetEpoch: state.resetEpoch,
  };
  const evidence = (n, kind, status, flatline) => ({
    id: `${ATTEMPT_ID_PREFIX}${String(index * 3 + n).padStart(2, '0')}`,
    examinationId: null,
    testCaseId: kind === 'VERIFY_REPLAY' ? TC_IDS[0] : null,
    kind,
    status,
    body: flatline ? UNTRUSTED_BODY : '{"error":"VALIDATION_FAILED"}',
    bodyTruncated: false,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    latencyMs: 0.031,
    flatline,
    stackTrace: null,
    meta,
    createdAt: at,
  });
  return {
    id: `${ATTEMPT_ID_PREFIX}${String(90 + index).padStart(2, '0')}`,
    findingId,
    result: pass ? 'PASS' : 'FAIL',
    assertions: [
      {
        id: 'REPLAY_STATUS',
        expected: 'status 400',
        observed: pass ? 'status 400' : 'status 500',
        passed: pass,
      },
      { id: 'BASELINE_STATUS', expected: 'status 200', observed: 'status 200', passed: true },
    ],
    before: exam.results[0],
    after: {
      replay: evidence(1, 'VERIFY_REPLAY', pass ? 400 : 500, !pass),
      baseline: evidence(2, 'VERIFY_BASELINE', 200, false),
    },
    treatmentSnapshot: { state: state.state, version: state.version, resetEpoch: state.resetEpoch },
    executionModes: {
      before: 'DIRECT_SERVICE_INVOCATION',
      replay: 'DIRECT_SERVICE_INVOCATION',
      baseline: 'DIRECT_SERVICE_INVOCATION',
    },
    // The gate lists the fixture's other finding so the NOT COVERED rendering is visible.
    notCovered: [exam.findings[1]],
    createdAt: at,
    beforeReset: false,
  };
}

/**
 * Routes every request to the API origin. `awake: false` aborts them like a sleeping
 * Backend; `awake: true` answers readiness, POST /sessions, admit, POST /examinations and
 * (task 2.30) Autopsy, finding detail, Apply Treatment, Reset and Verify Cure, keeping a
 * small synthetic Treatment_State per Patient. With `recovery` (task 3.14, `{ posts, gets }`
 * recorders) the Examination calls follow the capacity, 202-polling and abort scenario.
 * Returns the seen tokens.
 */
async function routeApi(context, { awake, recovery = null, ai = false }) {
  const tokens = [];
  const sessions = new Set();
  const treatments = new Map(
    PATIENT_IDS.map((id) => [id, { state: 'VULNERABLE', version: 0, resetEpoch: 0 }]),
  );
  const attempts = [];
  let autopsyRequested = false;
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
    const admit = /^\/patients\/([0-9a-f-]{36})\/admit$/.exec(pathname);
    if (request.method() === 'POST' && admit !== null) {
      const patient = sessionView(false).patients.find((p) => p.id === admit[1]);
      return route.fulfill({
        status: patient === undefined ? 404 : 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(patient ?? {}),
      });
    }
    // Task 3.14 scenario: 503 CAPACITY, then 202 RUNNING (polled: RUNNING, then
    // INTERRUPTED), then a terminal 200 ABORTED_TIMEOUT.
    if (recovery !== null && pathname === '/examinations' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}');
      recovery.posts.push(body.clientRequestId);
      const answer = (status, payload, extra = {}) =>
        route.fulfill({
          status,
          headers: { ...cors, ...extra },
          contentType: 'application/json',
          body: JSON.stringify(payload),
        });
      if (recovery.posts.length === 1) {
        return answer(
          503,
          {
            error: {
              code: 'CAPACITY',
              message: 'Every examination slot is in use.',
              limit: {
                scope: 'global',
                name: 'examination_slots',
                store: 'database',
                limit: 2,
                windowSeconds: 0,
              },
              retryAfterSeconds: RECOVERY_RETRY_AFTER_S,
            },
            requestId: 'gate-capacity',
          },
          { 'retry-after': String(RECOVERY_RETRY_AFTER_S) },
        );
      }
      if (recovery.posts.length === 2) {
        return answer(202, examinationWithStatus(body.patientId, 'RUNNING'));
      }
      return answer(200, examinationWithStatus(body.patientId, 'ABORTED_TIMEOUT', 'time_limit'));
    }
    if (
      recovery !== null &&
      pathname === `/examinations/${EXAM_ID}` &&
      request.method() === 'GET'
    ) {
      recovery.gets.push(Date.now());
      const view =
        recovery.gets.length === 1
          ? examinationWithStatus(PATIENT_IDS[2], 'RUNNING')
          : examinationWithStatus(PATIENT_IDS[2], 'INTERRUPTED', 'lease_expired');
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(view),
      });
    }
    if (request.method() === 'POST' && pathname === '/examinations') {
      const body = JSON.parse(request.postData() ?? '{}');
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(
          ai ? aiExaminationView(body.patientId) : examinationView(body.patientId),
        ),
      });
    }
    const reply = (status, payload) =>
      route.fulfill({
        status,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });
    const treat = /^\/patients\/([0-9a-f-]{36})\/(treatment|reset)$/.exec(pathname);
    if (request.method() === 'POST' && treat !== null && treatments.has(treat[1])) {
      const state = treatments.get(treat[1]);
      if (treat[2] === 'treatment') {
        const already = state.state === 'TREATED';
        if (!already) Object.assign(state, { state: 'TREATED', version: state.version + 1 });
        return reply(200, { alreadyApplied: already, treatment: treatmentView(state) });
      }
      const initial = state.state === 'VULNERABLE';
      if (!initial) {
        Object.assign(state, {
          state: 'VULNERABLE',
          version: state.version + 1,
          resetEpoch: state.resetEpoch + 1,
        });
      }
      return reply(200, { alreadyInitial: initial, treatment: treatmentView(state) });
    }
    const finding = /^\/findings\/([0-9a-f-]{36})(\/autopsy|\/verify-cure)?$/.exec(pathname);
    if (finding !== null && finding[1] === FINDING_IDS[0]) {
      const findingId = finding[1];
      if (request.method() === 'POST' && finding[2] === '/autopsy') {
        autopsyRequested = true;
        return reply(200, ai ? aiAutopsyView(findingId) : autopsyView(findingId));
      }
      if (request.method() === 'POST' && finding[2] === '/verify-cure') {
        const attempt = verificationView(
          attempts.length,
          findingId,
          treatments.get(PATIENT_IDS[0]),
        );
        attempts.push(attempt);
        return reply(200, attempt);
      }
      if (request.method() === 'GET' && finding[2] === undefined) {
        const base = examinationView(PATIENT_IDS[0]).findings[0];
        return reply(200, {
          ...base,
          ...(autopsyRequested
            ? { autopsy: ai ? aiAutopsyView(findingId) : autopsyView(findingId) }
            : {}),
          verifications: attempts,
        });
      }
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
  const header = (await response?.headerValue('content-security-policy')) ?? '';
  check(header.includes("frame-ancestors 'none'"), `${route} CSP header has frame-ancestors`);

  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check(bg === EXPECTED_BG, `${route} body background is ${EXPECTED_BG} (got ${bg})`);

  if (extra) await extra(page);

  // Give late hydration errors a moment to surface.
  await page.waitForTimeout(500);
  for (const p of problems) console.log(`      ${p}`);
  check(problems.length === 0, `${route} has no hydration warnings, console errors or page errors`);
  const violations = await cspViolations(page);
  for (const v of violations) console.log(`      CSP violation: ${v}`);
  check(violations.length === 0, `${route} runs with zero CSP violations`);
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

  check(
    (await page.getByTestId('open-room').count()) === 3,
    'each Patient card has its own OPEN ROOM key',
  );
  await page.getByTestId('open-room').first().click();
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

  await checkExamination(page);
  await checkCare(page);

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

const ADMITTED_SHORT_NAME = 'Authentication';

/**
 * Tasks 5.4 and 5.33: the admitted Patient's large bedside EKG and its mini EKG on the first
 * card are role="img" with the expected text alternative (waits for the card's history
 * load). Returns the outer monitors (screen plus visible CRT texts).
 */
async function checkEkg(page, step, stateText) {
  const expected = `${ADMITTED_SHORT_NAME} patient: ${stateText}`;
  const large = page.locator(
    '[data-testid="patient-workspace"] [data-testid="bedside-ekg"][data-variant="large"]',
  );
  const mini = page
    .getByTestId('patient-card')
    .first()
    .locator('[data-testid="bedside-ekg"][data-variant="mini"]');
  const matched = await eventually(
    page,
    (label) =>
      [...document.querySelectorAll('[data-testid="bedside-ekg-screen"]')].filter(
        (el) => el.getAttribute('role') === 'img' && el.getAttribute('aria-label') === label,
      ).length === 2,
    5_000,
    expected,
  );
  const screen = (monitor) => monitor.getByTestId('bedside-ekg-screen');
  const labels = [
    await screen(large).getAttribute('aria-label'),
    await screen(mini).getAttribute('aria-label'),
  ];
  check(
    matched && labels.every((l) => l === expected),
    `${step}: large and mini EKG are role="img" labeled "${expected}" (${labels.join(' | ')})`,
  );
  return { large, mini };
}

/** Task 2.27: Examination panel, results view, findings list and telemetry line. */
async function checkExamination(page) {
  const telemetryBefore = (await page.getByTestId('telemetry-status').textContent()) ?? '';
  check(
    telemetryBefore === 'Telemetry: NO TELEMETRY RECORDED',
    `telemetry line is idle before an Examination ("${telemetryBefore}")`,
  );
  const cardEkgs = page.locator(
    '[data-testid="patient-card"] [data-testid="bedside-ekg"][data-variant="mini"]',
  );
  check((await cardEkgs.count()) === 3, 'each Patient card has a mini bedside EKG');
  check(
    (await page.getByTestId('ekg-monitor').count()) === 0 &&
      (await page.getByTestId('ekg-sweep').count()) === 0,
    'the 5.4 sweep monitor is gone',
  );
  const idle = await checkEkg(page, 'idle', 'no telemetry recorded, leads not connected');
  check(
    (await idle.large.locator('path').count()) === 0 &&
      (await idle.large.getByTestId('ekg-pen').count()) === 0 &&
      (await text(idle.large.getByTestId('ekg-leads'))) === 'LEADS NOT CONNECTED',
    'idle EKG: "LEADS NOT CONNECTED", no trace and no pen',
  );
  const stepText = page.getByTestId('journey-step-text');
  const stepKey = page.getByTestId('step-primary-key');
  const step1 = await text(stepText);
  check(step1 === 'Step 1 of 7: Admit', `Room starts at step 1 ("${step1}")`);
  const startLabel = await text(stepKey);
  check(startLabel === 'START EXAMINATION', `step 1 primary key ("${startLabel}")`);
  await stepKey.click();
  const overview = page.getByTestId('results-overview');
  await overview.waitFor({ timeout: 10_000 }).catch(() => undefined);
  check((await overview.count()) === 1, 'START EXAMINATION shows the grouped results');
  check(
    (await page.getByTestId('execution-results').count()) === 0,
    'the full results table is folded behind Show details',
  );
  const step3 = await text(stepText);
  check(step3 === 'Step 3 of 7: Crash found', `journey reaches step 3 ("${step3}")`);
  await page.getByTestId('show-details').click();
  const results = page.getByTestId('execution-results');
  await results.waitFor({ timeout: 5_000 }).catch(() => undefined);
  check((await results.count()) === 1, 'Show details reveals the execution results');

  const source = (await page.getByTestId('generation-source').textContent()) ?? '';
  check(source.includes('DETERMINISTIC FALLBACK'), `generation source badge ("${source}")`);
  const reason = (await page.getByTestId('fallback-reason').textContent()) ?? '';
  check(reason === 'Fallback reason: not configured', `fallback reason category ("${reason}")`);
  const rows = page.getByTestId('result-row');
  check((await rows.count()) === 4, 'results list the baseline and three planned tests');
  const modes = await page.getByTestId('result-mode').allTextContents();
  check(
    modes.filter((m) => m === 'CONTROLLED IN-PROCESS SIMULATION').length === 3,
    `executed rows carry the mode label (${modes.join(' | ')})`,
  );
  const latencies = await page.getByTestId('result-latency').allTextContents();
  check(
    latencies.filter((l) => l === '0.04 ms (in-process)').length === 3,
    `sub-millisecond latency is shown as measured (${latencies.join(' | ')})`,
  );
  const statuses = await page.getByTestId('result-status').allTextContents();
  check(statuses.includes('NOT EXECUTED'), 'a planned test that did not run shows NOT EXECUTED');
  const chips = await results.getByTestId('class-chip').allTextContents();
  check(
    chips.some((c) => c.includes('UNHANDLED SERVER ERROR OBSERVED')),
    `class chips carry text (${chips.join(' | ')})`,
  );
  const bodies = await page.getByTestId('result-body').allTextContents();
  check(bodies.includes(UNTRUSTED_BODY), 'an untrusted response body renders as text');
  check(
    (await page
      .locator('[data-testid="patient-workspace"] img, [data-testid="patient-workspace"] script')
      .count()) === 0,
    'no markup from bodies reaches the DOM',
  );
  const telemetry = (await page.getByTestId('telemetry-status').textContent()) ?? '';
  check(
    telemetry === 'Telemetry: FLATLINE RECORDED',
    `telemetry line from results ("${telemetry}")`,
  );
  const flat = await checkEkg(page, 'flatline', 'flatline recorded, no pulse');
  const stroke = await flat.large
    .getByTestId('ekg-trace')
    .first()
    .evaluate((el) => getComputedStyle(el).stroke)
    .catch(() => '');
  check(stroke === EXPECTED_FLATLINE, `flatline EKG uses the flatline color (got ${stroke})`);
  const noPulse = await text(flat.large.getByTestId('ekg-no-pulse'));
  check(noPulse === 'NO PULSE', `flatline EKG shows "NO PULSE" ("${noPulse}")`);
  check((await page.getByTestId('finding').count()) === 2, 'findings list shows both findings');
  const live = await liveRegionText(page, (t) => t.startsWith('Examination completed'));
  check(
    live.startsWith('Examination completed'),
    `the live region announces the result ("${live}")`,
  );
  const polite = await page.locator('[aria-live="polite"]').count();
  check(polite === 1, `still exactly one polite aria-live region (found ${polite})`);
  const bodyText = (await page.locator('body').innerText()) ?? '';
  check(!/\breal\b/i.test(bodyText), 'the facility UI does not use the word "real"');

  await page.setViewportSize({ width: 360, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(overflow <= 0, `no horizontal scroll at 360 px (overflow ${overflow} px)`);
  await page.setViewportSize({ width: 1280, height: 800 });
}

async function text(locator) {
  return ((await locator.textContent()) ?? '').trim();
}

/**
 * Text of the single live region once `accept` holds (up to 5 s). The Status_Area
 * announcer (task 5.18) writes one message at a time and holds each one briefly, so a
 * newer message can reach the region a moment after the screen shows the result.
 */
async function liveRegionText(page, accept) {
  const region = page.getByTestId('live-region');
  const deadline = Date.now() + 5_000;
  let current = await text(region);
  while (!accept(current) && Date.now() < deadline) {
    await page.waitForTimeout(100);
    current = await text(region);
  }
  return current;
}

/** Task 2.30: Autopsy, Apply Treatment, Verify Cure PASS and Reset with its dialog. */
async function checkCare(page) {
  const workspace = page.getByTestId('patient-workspace');
  check(
    (await page.getByTestId('autopsy-panel').count()) === 0,
    'no separate Autopsy panel before an Autopsy is performed',
  );
  const chartKey = await text(page.getByTestId('primary-autopsy-key'));
  check(chartKey === 'PERFORM AUTOPSY', `primary chart Autopsy key ("${chartKey}")`);
  check(
    !/shown below/i.test((await workspace.innerText()) ?? ''),
    'no "shown below" label in the Room',
  );
  check(
    (await page.getByTestId('short-card-verify').count()) === 0,
    'non-primary findings have no Verify Cure key',
  );
  check(
    (await page.getByRole('button', { name: 'APPLY RECOMMENDED TREATMENT' }).count()) === 0,
    'no treatment control before the Autopsy exists',
  );
  const verifyLocked = await text(page.getByTestId('verify-locked'));
  check(
    verifyLocked === 'Verify Cure unlocks after a treatment is applied.',
    `Verify Cure shows its locked hint before it applies ("${verifyLocked}")`,
  );
  // Guided column in journey order (step bar, step panel, bedside EKG, primary chart, care,
  // folded rejections, Show details, Reset).
  const order = await workspace.evaluate((root) =>
    [
      'journey-step-bar',
      'step-action-panel',
      'bedside',
      'primary-chart',
      'verify-locked',
      'rejections-line',
      'show-details',
      'room-reset',
    ].map((id) => {
      const el = root.querySelector(`[data-testid="${id}"]`);
      return el === null ? -1 : [...root.querySelectorAll('*')].indexOf(el);
    }),
  );
  check(
    order.every((p, i) => p >= 0 && (i === 0 || p > order[i - 1])),
    `the Room is one guided column in journey order (${order.join(', ')})`,
  );
  const stepKey = page.getByTestId('step-primary-key');
  const autopsyKey = await text(stepKey);
  check(autopsyKey === 'PERFORM AUTOPSY', `step 3 primary key ("${autopsyKey}")`);
  await stepKey.click();
  await page
    .getByTestId('autopsy-report')
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  const drawer = page.getByTestId('autopsy-drawer');
  check(
    (await drawer.count()) === 1 && (await drawer.getByTestId('autopsy-panel').count()) === 1,
    'the Autopsy opens inline as a drawer under the primary chart',
  );
  const headingFocused = await page
    .waitForFunction(
      () => document.activeElement?.getAttribute('data-testid') === 'autopsy-heading',
      undefined,
      { timeout: 5_000 },
    )
    .then(() => true)
    .catch(() => false);
  check(headingFocused, 'the Autopsy heading takes the focus after PERFORM AUTOPSY');
  const expanded = await page.getByTestId('primary-autopsy-key').getAttribute('aria-expanded');
  check(expanded === 'true', `the chart key reports the open drawer (aria-expanded=${expanded})`);
  check(
    (await page.getByTestId('autopsy-observation').count()) === 1 &&
      (await page.getByTestId('autopsy-interpretation').count()) === 1,
    'Autopsy shows the deterministic observation and the interpretation as separate blocks',
  );
  const source = await text(page.getByTestId('autopsy-source'));
  check(source === 'Autopsy source: DETERMINISTIC FALLBACK', `Autopsy source label ("${source}")`);
  check(
    (await text(page.getByTestId('code-before'))) === CODE_BEFORE &&
      (await text(page.getByTestId('code-after'))) === CODE_AFTER,
    'before and after code render as text',
  );
  await page.getByTestId('copy-after').click();
  const copied = await page
    .getByTestId('copy-status')
    .first()
    .textContent({ timeout: 5_000 })
    .catch(() => '');
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check(copied === 'Copied' && clip === CODE_AFTER, `copy button writes the code ("${copied}")`);
  check(
    (await workspace.locator('img, script').count()) === 0,
    'no markup from Autopsy text reaches the DOM',
  );

  const apply = page.getByRole('button', { name: 'APPLY RECOMMENDED TREATMENT' });
  check((await apply.count()) === 1, 'exactly one APPLY RECOMMENDED TREATMENT control');
  const patch = await text(page.getByTestId('simulated-patch-notice'));
  check(patch.startsWith('Simulated patch in the controlled Demo_Lab.'), 'simulated patch notice');
  const resolves = await text(page.getByTestId('treatment-resolves'));
  check(
    resolves.includes('One synthetic weakness'),
    `treatment names its weakness ("${resolves}")`,
  );
  check(
    (await page.getByTestId('not-resolved').count()) === 0,
    'a valid rejection is not listed as unresolved',
  );
  await apply.click();
  await page
    .getByTestId('treatment-notice')
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  const notice = await text(page.getByTestId('treatment-notice'));
  check(
    notice.startsWith('Treatment applied'),
    `apply confirmation from the response ("${notice}")`,
  );
  const state = await text(page.getByTestId('patient-treatment-state'));
  check(state.includes('TREATED'), `Treatment_State refreshed in the store ("${state}")`);

  const step5 = await text(page.getByTestId('journey-step-text'));
  check(step5 === 'Step 5 of 7: Treat', `journey reaches step 5 ("${step5}")`);
  const verifyKey = await text(stepKey);
  check(verifyKey === 'VERIFY CURE', `step 5 primary key ("${verifyKey}")`);
  await stepKey.click();
  await page
    .getByTestId('verify-latest')
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  const result = await text(page.getByTestId('verify-result'));
  check(
    result === '✓PASS' || result === '✓ PASS',
    `Verify Cure PASS with icon and text ("${result}")`,
  );
  const scope = await text(page.getByTestId('verify-scope'));
  check(scope.startsWith('A PASS covers only the tested payload.'), 'Verify Cure scope notice');
  const modes = await page.getByTestId('evidence-mode').allTextContents();
  check(
    modes.length === 3 && modes.every((m) => m === 'CONTROLLED IN-PROCESS SIMULATION'),
    `before, replay and baseline evidence carry mode labels (${modes.join(' | ')})`,
  );
  const evidenceLatency = await page.getByTestId('evidence-latency').allTextContents();
  check(
    evidenceLatency.join('|') ===
      [
        'Latency: 0.04 ms (in-process)',
        'Latency: 0.031 ms (in-process)',
        'Latency: 0.031 ms (in-process)',
      ].join('|'),
    `Verify Cure evidence shows the measured latency (${evidenceLatency.join(' | ')})`,
  );
  check(
    (await page.getByTestId('assertion-row').count()) === 2,
    'Verify Cure lists each assertion',
  );
  const notCovered = await text(page.getByTestId('not-covered').first());
  check(notCovered.includes('NOT COVERED BY THIS TREATMENT'), 'other findings say NOT COVERED');
  const snapshot = await text(page.getByTestId('verify-snapshot'));
  check(
    snapshot.includes('TREATED (version 1'),
    `attempt shows its Treatment_State ("${snapshot}")`,
  );
  const recovered = await text(page.getByTestId('telemetry-status'));
  check(
    recovered === 'Telemetry: CURE VERIFIED FOR THE TESTED PAYLOAD',
    `telemetry line shows RECOVERED ("${recovered}")`,
  );
  await checkEkg(page, 'recovered', 'cure verified for the tested payload');
  const step7 = await text(page.getByTestId('journey-step-text'));
  check(step7 === 'Step 7 of 7: Recovered', `journey reaches step 7 ("${step7}")`);
  const live = await liveRegionText(page, (t) => t === 'Verify Cure PASS for the tested payload');
  check(live === 'Verify Cure PASS for the tested payload', `live region announces ("${live}")`);

  await page.getByTestId('reset-button').click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ timeout: 5_000 }).catch(() => undefined);
  check((await dialog.count()) === 1, 'Reset opens a confirm dialog');
  let trapped = true;
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(
      () => document.querySelector('[role="dialog"]')?.contains(document.activeElement) ?? false,
    );
    trapped &&= inside;
  }
  check(trapped, 'the reset dialog traps keyboard focus');
  await dialog.getByRole('button', { name: 'Confirm reset' }).click();
  await page
    .getByText('History was preserved', { exact: false })
    .first()
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  const resetNotice = await text(page.getByTestId('treatment-notice'));
  check(resetNotice.includes('History was preserved'), `reset says history was preserved`);
  const markers = await page.getByTestId('before-reset').count();
  check(
    markers >= 3,
    `findings and attempts before the reset are marked BEFORE RESET (${markers})`,
  );
  const telemetry = await text(page.getByTestId('telemetry-status'));
  check(
    telemetry === 'Telemetry: RESET, NO NEW TELEMETRY',
    `telemetry after reset ("${telemetry}")`,
  );
  await checkEkg(page, 'after reset', 'reset, no new telemetry, leads not connected');
  const history = await text(page.getByTestId('verify-attempt').first());
  check(
    history.includes('TREATED (version 1'),
    'past attempt keeps its Treatment_State after reset',
  );

  const polite = await page.locator('[aria-live="polite"]').count();
  check(polite === 1, `exactly one polite aria-live region after the care flow (found ${polite})`);
  const body = (await page.locator('body').innerText()) ?? '';
  check(!/\breal\b/i.test(body), 'the care panels do not use the word "real"');
  check(!/\bsecure\b/i.test(await workspace.innerText()), 'the workspace never says "secure"');

  await page.setViewportSize({ width: 360, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(overflow <= 0, `care panels: no horizontal scroll at 360 px (overflow ${overflow} px)`);
  await page.setViewportSize({ width: 1280, height: 800 });
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** Longer than the 2 s DARK crossfade plus its 2.5 s cleanup fallback. */
const DARKENING_SETTLE_MS = 2_700;
/** Longer than the step-change reveal transition of task 5.10. */
const REVEAL_SETTLE_MS = 1_000;

/** axe WCAG 2.x A and AA scan with color-contrast at 360 px and 1920 px. */
async function checkAxe(page, where) {
  for (const width of [360, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    for (const v of violations) {
      for (const n of v.nodes) {
        console.log(`      axe ${v.id}: ${n.target.join(' ')} ${n.html.slice(0, 160)}`);
        console.log(`        ${(n.failureSummary ?? '').replace(/\s+/g, ' ')}`);
      }
    }
    check(violations.length === 0, `${where}: axe clean at ${width} px (${violations.length})`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

/**
 * Task 4.11: AI labels in the grouped results, the detail view and the Autopsy panel, with
 * axe scans of those surfaces. The synthetic Backend answers with a MIXED test set and an
 * AI-generated Autopsy; no Gemini call is made.
 */
async function checkAiSurfaces(page) {
  const workspace = page.getByTestId('patient-workspace');
  await workspace.waitFor({ timeout: 10_000 }).catch(() => undefined);
  check(
    (await workspace.count()) === 1,
    'AI labels: the workspace of the restored Patient is open',
  );
  await page.getByTestId('step-primary-key').click();
  const overview = page.getByTestId('results-overview');
  await overview.waitFor({ timeout: 10_000 }).catch(() => undefined);
  const source = await text(page.getByTestId('overview-source'));
  check(
    source === 'AI GENERATED + DETERMINISTIC FALLBACK',
    `AI labels: mixed source label without a fallback reason ("${source}")`,
  );
  const discards = await text(page.getByTestId('overview-discards'));
  check(discards === '2 AI ITEMS DISCARDED', `AI labels: discard count ("${discards}")`);
  const note = await text(page.getByTestId('primary-ai-note'));
  check(
    note.startsWith('AI NOTE (UNTRUSTED)') && note.includes(AI_NOTE),
    `AI labels: the primary chart shows the AI note as text ("${note}")`,
  );
  await page.getByTestId('show-details').click();
  const log = await text(page.getByTestId('discard-log'));
  check(
    log.includes('AI item 3: unexpected property') && log.includes('AI item 6: payload too large'),
    `AI labels: the detail view lists the discard log ("${log}")`,
  );
  const sources = await page
    .getByTestId('execution-results')
    .locator('[data-label="Source"]')
    .allTextContents();
  check(
    sources.filter((s) => s === 'AI GENERATED').length === 2 &&
      sources.includes('DETERMINISTIC FALLBACK'),
    `AI labels: per-test source in the detail table (${sources.join(' | ')})`,
  );
  const notes = await page.getByText('AI NOTE (UNTRUSTED)', { exact: true }).count();
  check(notes >= 3, `AI labels: every AI note carries AI NOTE (UNTRUSTED) (${notes})`);
  check(
    (await workspace.locator('b, img, script').count()) === 0,
    'AI labels: no markup from AI notes reaches the DOM',
  );
  await page.waitForTimeout(DARKENING_SETTLE_MS);
  await checkAxe(page, 'AI-labeled results');

  await page.getByTestId('step-primary-key').click();
  await page
    .getByTestId('autopsy-report')
    .waitFor({ timeout: 10_000 })
    .catch(() => undefined);
  const autopsySource = await text(page.getByTestId('autopsy-source'));
  check(
    autopsySource === 'Autopsy source: AI GENERATED',
    `AI labels: Autopsy source label ("${autopsySource}")`,
  );
  check(
    (await page.getByTestId('autopsy-fallback').count()) === 0 &&
      (await page.getByTestId('autopsy-ai-notice').count()) === 1,
    'AI labels: an AI Autopsy shows the untrusted notice and no fallback reason',
  );
  // Let the step-change reveal (opacity fade, task 5.10) finish: a half-faded summary would
  // be scanned mid-transition.
  await page.waitForTimeout(REVEAL_SETTLE_MS);
  await checkAxe(page, 'AI-labeled Autopsy');
  const body = (await page.locator('body').innerText()) ?? '';
  check(!/\breal\b/i.test(body), 'AI labels: the AI surfaces do not use the word "real"');
}

/** Polls `predicate` in the page until true or `timeoutMs`; returns the last value. */
async function eventually(page, predicate, timeoutMs, arg = null) {
  return page
    .waitForFunction(predicate, arg, { timeout: timeoutMs, polling: 100 })
    .then(() => true)
    .catch(() => false);
}

/**
 * Task 3.14: 503 CAPACITY notice with a retry gated by Retry-After, a 202 that is polled
 * every 1.5 s until INTERRUPTED, then a terminal ABORTED_TIMEOUT that is never polled.
 */
async function checkRecovery(page, recovery) {
  const workspace = page.getByTestId('patient-workspace');
  await workspace.waitFor({ timeout: 10_000 }).catch(() => undefined);
  check((await workspace.count()) === 1, 'recovery: the workspace of the restored Patient is open');

  await page.getByTestId('step-primary-key').click();
  const limit = page.locator('[data-testid="status-area"] [data-kind="CAPACITY"]');
  await limit.waitFor({ timeout: 10_000 }).catch(() => undefined);
  const limitText = await text(limit);
  check(
    limitText.includes('FACILITY AT CAPACITY') &&
      limitText.includes('Every examination slot of the facility is in use.'),
    `503 CAPACITY shows the themed capacity notice ("${limitText.slice(0, 80)}")`,
  );
  check(
    (await page.getByTestId('limit-notice').count()) === 0,
    'the capacity notice is listed once, in the Status_Area',
  );
  const retry = limit.getByTestId('status-retry');
  check(await retry.isDisabled(), 'the capacity retry is disabled before Retry-After');
  const enabled = await eventually(
    page,
    () => {
      const button = document.querySelector('[data-kind="CAPACITY"] [data-testid="status-retry"]');
      return button !== null && !button.hasAttribute('disabled');
    },
    RECOVERY_RETRY_AFTER_S * 1000 + 3000,
  );
  check(enabled, 'the capacity retry becomes available after Retry-After');
  check(recovery.posts.length === 1, 'no automatic retry loop after a 503 CAPACITY');

  await retry.click();
  const pollNotice = page.getByTestId('poll-notice');
  await pollNotice.waitFor({ timeout: 5_000 }).catch(() => undefined);
  const pollText = await text(pollNotice);
  check(
    pollText.includes('EXAMINATION RUNNING'),
    `a 202 RUNNING view shows the status-check notice ("${pollText.slice(0, 60)}")`,
  );
  const stopped = page.locator('[data-testid="status-area"] [data-kind="EXAMINATION_STATUS"]');
  const interrupted = await eventually(
    page,
    () =>
      (document.querySelector('[data-kind="EXAMINATION_STATUS"]')?.textContent ?? '').includes(
        'EXAMINATION INTERRUPTED',
      ),
    10_000,
  );
  check(interrupted, 'polling reaches the INTERRUPTED view');
  check(
    recovery.posts.length === 2 && recovery.gets.length === 2,
    `one 202, then two status checks (posts ${recovery.posts.length}, gets ${recovery.gets.length})`,
  );
  const gap = recovery.gets.length === 2 ? recovery.gets[1] - recovery.gets[0] : 0;
  check(gap >= 1400, `status checks are about 1.5 s apart (${gap} ms)`);
  const notice = await text(stopped);
  check(
    notice.includes('2 completed, 1 not executed.') &&
      notice.includes('The facility restarted or lost contact') &&
      notice.includes('were kept below'),
    'the interrupted notice shows counts, a plain reason and that results were kept',
  );
  check(!notice.includes('lease_expired'), 'the raw abort reason is not shown');
  check(
    (await page.getByTestId('examination-stopped').count()) === 0,
    'the interrupted notice is listed once, in the Status_Area',
  );
  const overviewStopped = await text(page.getByTestId('overview-stopped'));
  check(
    overviewStopped.startsWith('EXAMINATION INTERRUPTED'),
    `the results label line names the interruption ("${overviewStopped}")`,
  );
  await page.getByTestId('show-details').click();
  const rows = page.getByTestId('result-row');
  check((await rows.count()) === 4, 'completed results stay visible after the interruption');
  let notExecutedWithoutClass = 0;
  for (let i = 0; i < (await rows.count()); i += 1) {
    const row = rows.nth(i);
    if ((await text(row.getByTestId('result-status'))) !== 'NOT EXECUTED') continue;
    if ((await row.getByTestId('class-chip').count()) === 0) notExecutedWithoutClass += 1;
  }
  check(notExecutedWithoutClass === 1, 'the NOT EXECUTED row shows no class');
  const live = await liveRegionText(page, (t) => t.startsWith('EXAMINATION INTERRUPTED'));
  check(live.startsWith('EXAMINATION INTERRUPTED'), `the live region announces it ("${live}")`);
  const getsAtStop = recovery.gets.length;
  await page.waitForTimeout(3500);
  check(recovery.gets.length === getsAtStop, 'no status check after the terminal status');

  await stopped.getByTestId('status-retry').click();
  const aborted = await eventually(
    page,
    () =>
      (document.querySelector('[data-kind="EXAMINATION_STATUS"]')?.textContent ?? '').includes(
        'EXAMINATION ABORTED: TIME LIMIT EXCEEDED',
      ),
    10_000,
  );
  check(aborted, 'Start a new Examination shows EXAMINATION ABORTED: TIME LIMIT EXCEEDED');
  check(
    recovery.posts.length === 3 && new Set(recovery.posts).size === 3,
    'each user start sends a new clientRequestId',
  );
  await page.waitForTimeout(2000);
  check(recovery.gets.length === getsAtStop, 'a terminal 200 is never polled');

  const polite = await page.locator('[aria-live="polite"]').count();
  check(polite === 1, `recovery: exactly one polite aria-live region (found ${polite})`);
  const body = (await page.locator('body').innerText()) ?? '';
  check(!/\breal\b/i.test(body), 'the recovery notices do not use the word "real"');
  await page.setViewportSize({ width: 360, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(
    overflow <= 0,
    `recovery notices: no horizontal scroll at 360 px (overflow ${overflow} px)`,
  );
  await page.setViewportSize({ width: 1280, height: 800 });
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
    await recordCspViolations(asleep);
    await routeApi(asleep, { awake: false });
    await checkPage(asleep, baseUrl, '/', checkAwakening);
    await checkPage(asleep, baseUrl, '/help/', async (page) => {
      const text = (await page.getByTestId('execution-mode-limitation').textContent()) ?? '';
      check(text.includes('are not exercised'), '/help/ shows the execution mode limitation');
      const body = (await page.locator('body').innerText()) ?? '';
      check(!/\breal\b/i.test(body), '/help/ does not use the word "real"');
      check(!/\bsecure\b/i.test(body), '/help/ does not use the word "secure"');
      check(
        body.includes('controlled in-process simulation'),
        '/help/ uses the "controlled in-process simulation" wording',
      );
      const scope = (await page.getByTestId('help-verify-scope').textContent()) ?? '';
      check(
        scope.includes('covers only the tested payload'),
        '/help/ states that Verify Cure covers only the tested payload',
      );
      check(
        body.includes('DETERMINISTIC FALLBACK') && body.includes('synthetic'),
        '/help/ shows the data handling notice',
      );
      const gemini = (await page.getByTestId('help-gemini-notice').textContent()) ?? '';
      check(
        gemini.includes('only when a Gemini API key is configured') &&
          gemini.includes('sanitized copy') &&
          gemini.includes('data terms of the provider for the Gemini API tier in use') &&
          !body.includes('No Examination data is sent to an AI provider'),
        '/help/ shows the Gemini data notice (Req 16.6)',
      );
      check(
        body.includes('derived from recorded results') && body.includes('atmosphere'),
        '/help/ explains display rhythms and room conditions',
      );
      const soundOff = (await page.getByTestId('help-sound-off').textContent()) ?? '';
      check(soundOff.includes('MONITOR SOUND'), '/help/ explains how to turn monitor sound off');
    });
    await asleep.close();

    const awake = await browser.newContext({ javaScriptEnabled: true });
    await awake.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });
    await recordCspViolations(awake);
    const tokens = await routeApi(awake, { awake: true });
    await checkPage(awake, baseUrl, `/?patient=${PATIENT_IDS[1]}`, (page) =>
      checkFacility(page, tokens),
    );
    await awake.close();

    const aiContext = await browser.newContext({ javaScriptEnabled: true });
    await recordCspViolations(aiContext);
    await routeApi(aiContext, { awake: true, ai: true });
    await checkPage(aiContext, baseUrl, `/?patient=${PATIENT_IDS[0]}`, checkAiSurfaces);
    await aiContext.close();

    const recoveryContext = await browser.newContext({ javaScriptEnabled: true });
    await recordCspViolations(recoveryContext);
    const recovery = { posts: [], gets: [] };
    await routeApi(recoveryContext, { awake: true, recovery });
    await checkPage(recoveryContext, baseUrl, `/?patient=${PATIENT_IDS[2]}`, (page) =>
      checkRecovery(page, recovery),
    );
    await recoveryContext.close();

    const reduced = await browser.newContext({ reducedMotion: 'reduce' });
    await recordCspViolations(reduced);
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

    // Control: the policy is enforced, so an injected inline script does not run.
    const control = await browser.newContext();
    await recordCspViolations(control);
    await routeApi(control, { awake: false });
    const probe = await control.newPage();
    await probe.goto(`${baseUrl}/help/`, { waitUntil: 'load' });
    const ran = await probe.evaluate(() => {
      const s = document.createElement('script');
      s.textContent = 'window.__cspInlineRan = true;';
      document.head.appendChild(s);
      return window.__cspInlineRan === true;
    });
    await probe.waitForTimeout(200);
    const blocked = await cspViolations(probe);
    check(
      !ran && blocked.some((v) => v.startsWith('script-src')),
      `CSP is enforced: an injected inline script is blocked (${blocked.join(' | ')})`,
    );
    await control.close();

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
