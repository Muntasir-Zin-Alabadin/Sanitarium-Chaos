// Session creation limits and the overall request window against PostgreSQL 16 (task 3.7;
// design 3.4, 3.13, 11, 4.1 row 3; Req 2.11, 25.3, 25.9, 38.3, 38.8, 38.11, 38.21, 38.22,
// 38.25, 32.11).
//
// Database windows are moved with database time (`created_at = now() - interval`,
// `expires_at = now() - interval`), never a process clock. The in-memory request window
// gets a manual clock through the REQUEST_WINDOW provider.
import { ErrorEnvelope, generateSessionToken, SessionView } from '@sanitarium/contracts';
import request from 'supertest';
import { REQUEST_WINDOW, RequestWindow } from '../../src/http/request-window';
import { PrismaService } from '../../src/prisma/prisma.service';
import { hashSessionToken } from '../../src/session/session-token-hash';
import { SESSION_CREATION_WINDOW_SECONDS } from '../../src/session/session-creation-limits';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type ProviderOverride, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const ORIGIN = 'http://localhost:3000';

function expectCors(res: request.Response): void {
  expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
  expect(res.headers['access-control-expose-headers']).toBe('Retry-After, X-Request-Id');
  expect(res.headers.vary).toMatch(/\bOrigin\b/);
}

function expectRejection(res: request.Response, status: number, code: string) {
  expect(res.status).toBe(status);
  const envelope = ErrorEnvelope.parse(res.body);
  expect(envelope.error.code).toBe(code);
  expect(envelope.requestId).toBe(res.headers['x-request-id']);
  expect(res.headers['retry-after']).toBe(String(envelope.error.retryAfterSeconds));
  expectCors(res);
  return envelope.error;
}

describeWithDatabase('Session creation limits and request window (task 3.7)', () => {
  const db = useTestDatabase();
  const prisma = () => db().prisma;
  const apps: TestApp[] = [];

  async function app(
    overrides: Record<string, string> = {},
    providers: readonly ProviderOverride[] = [],
  ): Promise<TestApp> {
    const testApp = await createTestApp({
      config: createTestConfig(overrides),
      overrides: [{ token: PrismaService, useValue: db().prisma }, ...providers],
    });
    apps.push(testApp);
    return testApp;
  }

  beforeEach(async () => {
    // Every test starts with an empty Session table, so window counts are its own.
    await prisma().$executeRaw`DELETE FROM session`;
  });

  afterEach(async () => {
    for (const testApp of apps.splice(0)) await testApp.close();
  });

  const create = (testApp: TestApp, token: string) =>
    request(testApp.server).post('/sessions').set(HEADER, token).set('Origin', ORIGIN).send({});

  async function newSession(testApp: TestApp): Promise<string> {
    const token = generateSessionToken();
    const res = await create(testApp, token);
    expect(res.status).toBe(201);
    return token;
  }

  async function sessionExists(token: string): Promise<boolean> {
    return (await prisma().session.count({ where: { tokenHash: hashSessionToken(token) } })) > 0;
  }

  it('the creation budget gives 429 with database limit metadata; resume still works', async () => {
    const testApp = await app({ SESSION_CREATE_PER_MINUTE: '3' });
    const tokens = [
      await newSession(testApp),
      await newSession(testApp),
      await newSession(testApp),
    ];
    // The oldest creation leaves the window in about 10 s by database time.
    await prisma().$executeRaw`
      UPDATE session SET created_at = now() - interval '50 seconds'
      WHERE token_hash = ${hashSessionToken(tokens[0]!)}`;

    const rejectedToken = generateSessionToken();
    const error = expectRejection(await create(testApp, rejectedToken), 429, 'RATE_LIMITED');
    expect(error.limit).toEqual({
      scope: 'global',
      name: 'session_creation_rate',
      store: 'database',
      limit: 3,
      windowSeconds: SESSION_CREATION_WINDOW_SECONDS,
    });
    expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(9);
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(11);
    expect(await sessionExists(rejectedToken)).toBe(false);
    expect(await prisma().patient.count()).toBe(9);

    // Resume of an existing active Session is never limited (Req 2.11).
    const resumed = await create(testApp, tokens[1]!);
    expect(resumed.status).toBe(200);
    expect(SessionView.parse(resumed.body).created).toBe(false);

    // Once the oldest creation is older than 60 s by database time, one more is admitted.
    await prisma().$executeRaw`
      UPDATE session SET created_at = now() - interval '61 seconds'
      WHERE token_hash = ${hashSessionToken(tokens[0]!)}`;
    expect((await create(testApp, rejectedToken)).status).toBe(201);
    expectRejection(await create(testApp, generateSessionToken()), 429, 'RATE_LIMITED');
  });

  it('the active Session cap gives 503 CAPACITY; resume works at capacity; expiry frees a place', async () => {
    const testApp = await app({ MAX_ACTIVE_SESSIONS: '2' });
    const [a, b] = [await newSession(testApp), await newSession(testApp)];

    const rejectedToken = generateSessionToken();
    const error = expectRejection(await create(testApp, rejectedToken), 503, 'CAPACITY');
    expect(error.limit).toEqual({
      scope: 'global',
      name: 'active_sessions',
      store: 'database',
      limit: 2,
      windowSeconds: 0,
    });
    expect(error.retryAfterSeconds).toBe(testApp.config.RETRY_AFTER_SECONDS);
    expect(await sessionExists(rejectedToken)).toBe(false);

    for (const token of [a, b]) {
      expect((await create(testApp, token)).status).toBe(200);
      expect((await request(testApp.server).get('/patients').set(HEADER, token)).status).toBe(200);
    }

    await prisma().$executeRaw`
      UPDATE session SET expires_at = now() - interval '1 second'
      WHERE token_hash = ${hashSessionToken(a)}`;
    expect((await create(testApp, rejectedToken)).status).toBe(201);
  });

  it('the storage guard gives 503 CAPACITY for a new Session and still serves existing ones', async () => {
    const before = await app();
    const existing = await newSession(before);

    // An empty migrated PostgreSQL database is several MB, so a 1 MB guard is exceeded.
    const guarded = await app({ DB_SIZE_GUARD_MB: '1' });
    const rejectedToken = generateSessionToken();
    const error = expectRejection(await create(guarded, rejectedToken), 503, 'CAPACITY');
    expect(error.limit).toEqual({
      scope: 'global',
      name: 'storage',
      store: 'database',
      limit: 1,
      windowSeconds: 0,
    });
    expect(error.retryAfterSeconds).toBe(guarded.config.RETRY_AFTER_SECONDS);
    expect(await sessionExists(rejectedToken)).toBe(false);

    const resumed = await create(guarded, existing);
    expect(resumed.status).toBe(200);
    expect((await request(guarded.server).get('/session').set(HEADER, existing)).status).toBe(200);
  });

  it('the request window gives 429 (memory) with CORS headers, exempts health and recovers', async () => {
    let now = 0;
    const window = new RequestWindow(3, () => now);
    const testApp = await app({}, [{ token: REQUEST_WINDOW, useValue: window }]);
    const token = await newSession(testApp); // request 1
    const get = () =>
      request(testApp.server).get('/session').set(HEADER, token).set('Origin', ORIGIN);
    expect((await get()).status).toBe(200); // 2
    now = 20_000;
    expect((await get()).status).toBe(200); // 3

    const error = expectRejection(await get(), 429, 'RATE_LIMITED');
    expect(error.limit).toEqual({
      scope: 'global',
      name: 'overall_request_rate',
      store: 'memory',
      limit: 3,
      windowSeconds: 60,
    });
    expect(error.retryAfterSeconds).toBe(40);
    // POST /sessions is counted too, before any database work.
    const blockedToken = generateSessionToken();
    expectRejection(await create(testApp, blockedToken), 429, 'RATE_LIMITED');
    expect(await sessionExists(blockedToken)).toBe(false);

    // Health is exempt and does not consume the window.
    for (const path of ['/health/live', '/health/ready']) {
      const res = await request(testApp.server).get(path).set('Origin', ORIGIN);
      expect(res.status).toBe(200);
      expectCors(res);
    }

    // The oldest two admissions (time 0) leave the window at 60 s.
    now = 60_000;
    expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(200);
    expectRejection(await get(), 429, 'RATE_LIMITED');
  });

  it('a simulated restart resets only the request window; the creation budget persists', async () => {
    const limits = { REQUEST_WINDOW_PER_MINUTE: '2', SESSION_CREATE_PER_MINUTE: '1' };
    const first = await app(limits);
    const token = await newSession(first); // window 1, budget 1 of 1
    expectRejection(await create(first, generateSessionToken()), 429, 'RATE_LIMITED'); // window 2
    const windowError = expectRejection(await create(first, token), 429, 'RATE_LIMITED');
    expect(windowError.limit?.store).toBe('memory');
    await first.close();
    apps.splice(apps.indexOf(first), 1);

    const restarted = await app(limits);
    expect((await create(restarted, token)).status).toBe(200);
    const budgetError = expectRejection(
      await create(restarted, generateSessionToken()),
      429,
      'RATE_LIMITED',
    );
    expect(budgetError.limit?.name).toBe('session_creation_rate');
    expect(budgetError.limit?.store).toBe('database');
  });
});
