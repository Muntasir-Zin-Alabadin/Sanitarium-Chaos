// Per-Session execution quota against PostgreSQL 16 (task 3.6; design 3.11, 3.13, 4.1;
// Req 11.4, 11.5, 11.6, 25.1, 38.11).
//
// Window decisions follow database time, so the window is moved by writing
// `exec_window_start = now() - interval` in SQL, never by a fake clock.
import { randomBytes, randomUUID } from 'node:crypto';
import { ErrorEnvelope, ExaminationView, SessionView, type SeedKey } from '@sanitarium/contracts';
import request from 'supertest';
import { OrphanInterruptionService } from '../../src/examination/orphan-interruption.service';
import { TestGenerator } from '../../src/generation/test-generator';
import { LeaseService, type LeaseHandle } from '../../src/lease/lease.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  ExecutionQuotaService,
  QUOTA_WINDOW_SECONDS,
} from '../../src/session/execution-quota.service';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

interface Session {
  readonly token: string;
  readonly sessionId: string;
  readonly patients: { id: string; seedKey: SeedKey }[];
}

describeWithDatabase('Per-Session execution quota (task 3.6)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaService => db().prisma as unknown as PrismaService;
  const apps: TestApp[] = [];

  async function app(overrides: Record<string, string> = {}): Promise<TestApp> {
    const testApp = await createTestApp({
      config: createTestConfig(overrides),
      overrides: [{ token: PrismaService, useValue: db().prisma }],
    });
    await testApp.app.get(OrphanInterruptionService).startupInterruption;
    apps.push(testApp);
    return testApp;
  }

  afterEach(async () => {
    for (const testApp of apps.splice(0)) await testApp.close();
    await prisma().$executeRaw`DELETE FROM lease`;
  });

  async function newSession(testApp: TestApp): Promise<Session> {
    const token = randomBytes(32).toString('base64url');
    const res = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    expect(res.status).toBe(201);
    const view = SessionView.parse(res.body);
    return {
      token,
      sessionId: view.sessionId,
      patients: view.patients.map((p) => ({ id: p.id, seedKey: p.seedKey })),
    };
  }

  const start = (testApp: TestApp, token: string, patientId: string) =>
    request(testApp.server)
      .post('/examinations')
      .set(HEADER, token)
      .send({ patientId, clientRequestId: randomUUID() });

  async function counter(sessionId: string): Promise<{ count: number; windowStart: Date }> {
    const row = await prisma().session.findUniqueOrThrow({
      where: { id: sessionId },
      select: { execCount: true, execWindowStart: true },
    });
    return { count: row.execCount, windowStart: row.execWindowStart };
  }

  async function quotaView(testApp: TestApp, token: string) {
    const res = await request(testApp.server).get('/session').set(HEADER, token);
    expect(res.status).toBe(200);
    return SessionView.parse(res.body).quota;
  }

  /** Seconds until the stored window ends, by database time. */
  async function dbSecondsUntilReset(sessionId: string): Promise<number> {
    const rows = await prisma().$queryRaw<{ s: number }[]>`
      SELECT extract(epoch FROM exec_window_start + interval '24 hours' - now())::float8 AS s
      FROM session WHERE id = ${sessionId}::uuid`;
    return rows[0]!.s;
  }

  it('an exhausted quota gives 429 with session limit metadata and Retry-After, and writes nothing', async () => {
    const testApp = await app();
    const session = await newSession(testApp);
    const limit = testApp.config.EXECUTIONS_PER_SESSION_DAY;
    // 10 left in the open window: less than the 11 an Examination reserves.
    await prisma().session.update({
      where: { id: session.sessionId },
      data: { execCount: limit - 10 },
    });
    const before = await counter(session.sessionId);

    const res = await start(testApp, session.token, session.patients[0]!.id);
    expect(res.status).toBe(429);
    const body = ErrorEnvelope.parse(res.body).error;
    expect(body.code).toBe('RATE_LIMITED');
    expect(body.limit).toEqual({
      scope: 'session',
      name: 'session_execution_quota',
      store: 'database',
      limit,
      windowSeconds: QUOTA_WINDOW_SECONDS,
      remaining: 10,
      resetsAt: new Date(before.windowStart.getTime() + QUOTA_WINDOW_SECONDS * 1000).toISOString(),
    });
    const expected = await dbSecondsUntilReset(session.sessionId);
    expect(res.headers['retry-after']).toBe(String(body.retryAfterSeconds));
    expect(body.retryAfterSeconds).toBeGreaterThanOrEqual(Math.floor(expected) - 1);
    expect(body.retryAfterSeconds).toBeLessThanOrEqual(Math.ceil(expected) + 1);

    expect(await counter(session.sessionId)).toEqual(before);
    expect(await prisma().examination.count({ where: { sessionId: session.sessionId } })).toBe(0);
    expect(await prisma().lease.count()).toBe(0);
    const quota = await quotaView(testApp, session.token);
    expect(quota.executionsRemaining).toBe(10);
  });

  it('a fallback run refunds its unused reservation; Verify Cure uses 2 and gives 429 when 1 is left', async () => {
    const testApp = await app();
    const session = await newSession(testApp);
    const limit = testApp.config.EXECUTIONS_PER_SESSION_DAY;

    const res = await start(testApp, session.token, session.patients[0]!.id);
    expect(res.status).toBe(200);
    const view = ExaminationView.parse(res.body);
    expect([view.status, view.generation?.source]).toEqual(['COMPLETED', 'DETERMINISTIC_FALLBACK']);
    // Baseline plus the 9 fallback TestCases: 10 used of the 11 reserved.
    const used = 1 + view.executedCount;
    expect(used).toBe(10);
    expect((await counter(session.sessionId)).count).toBe(used);
    expect((await quotaView(testApp, session.token)).executionsRemaining).toBe(limit - used);

    const primary = view.findings.find((f) => f.isPrimary);
    expect(primary).toBeDefined();
    const verify = () =>
      request(testApp.server)
        .post(`/findings/${primary!.id}/verify-cure`)
        .set(HEADER, session.token)
        .send({});
    expect((await verify()).status).toBe(200);
    expect((await counter(session.sessionId)).count).toBe(used + 2);

    await prisma().session.update({
      where: { id: session.sessionId },
      data: { execCount: limit - 1 },
    });
    const rejected = await verify();
    expect(rejected.status).toBe(429);
    const body = ErrorEnvelope.parse(rejected.body).error;
    expect([body.limit?.name, body.limit?.remaining]).toEqual(['session_execution_quota', 1]);
    expect(rejected.headers['retry-after']).toBe(String(body.retryAfterSeconds));
    expect((await counter(session.sessionId)).count).toBe(limit - 1);
  });

  it('a 503 job-slot rejection refunds the whole reservation', async () => {
    const testApp = await app({ MAX_ACTIVE_JOBS: '1' });
    const session = await newSession(testApp);
    const leases = testApp.app.get(LeaseService);
    const job = (await leases.acquire('JOB')) as LeaseHandle;

    const res = await start(testApp, session.token, session.patients[0]!.id);
    expect(res.status).toBe(503);
    expect((await counter(session.sessionId)).count).toBe(0);
    await leases.release(job);
  });

  it('the window resets by database time: an ended window admits again, an open one does not', async () => {
    const testApp = await app();
    const session = await newSession(testApp);
    const limit = testApp.config.EXECUTIONS_PER_SESSION_DAY;

    // Window still open for about 60 s: 429 with Retry-After near 60.
    await prisma().$executeRaw`
      UPDATE session SET exec_count = ${limit}::int,
        exec_window_start = now() - interval '23 hours 59 minutes'
      WHERE id = ${session.sessionId}::uuid`;
    const rejected = await start(testApp, session.token, session.patients[0]!.id);
    expect(rejected.status).toBe(429);
    const body = ErrorEnvelope.parse(rejected.body).error;
    expect(body.limit?.remaining).toBe(0);
    expect(body.retryAfterSeconds).toBeGreaterThanOrEqual(50);
    expect(body.retryAfterSeconds).toBeLessThanOrEqual(61);
    expect((await quotaView(testApp, session.token)).executionsRemaining).toBe(0);

    // Window ended one second ago: SessionView shows the full quota, and the next
    // Examination opens a new window at database now().
    await prisma().$executeRaw`
      UPDATE session SET exec_window_start = now() - interval '24 hours 1 second'
      WHERE id = ${session.sessionId}::uuid`;
    expect((await quotaView(testApp, session.token)).executionsRemaining).toBe(limit);
    const ok = await start(testApp, session.token, session.patients[0]!.id);
    expect(ok.status).toBe(200);
    const after = await counter(session.sessionId);
    expect(after.count).toBe(10);
    expect(await dbSecondsUntilReset(session.sessionId)).toBeGreaterThan(QUOTA_WINDOW_SECONDS - 60);
  });

  it('concurrent Examinations never reserve more than the limit', async () => {
    // Room for exactly two Examination reservations (2 x 11 = 22).
    const testApp = await app({
      EXECUTIONS_PER_SESSION_DAY: '22',
      MAX_CONCURRENT_EXAMINATIONS: '3',
    });
    const session = await newSession(testApp);
    const generator = testApp.app.get(TestGenerator);
    const original = generator.generate.bind(generator);
    let parked = 0;
    let release!: () => void;
    const opened = new Promise<void>((resolve) => (release = resolve));
    let bothParked!: () => void;
    const twoParked = new Promise<void>((resolve) => (bothParked = resolve));
    jest.spyOn(generator, 'generate').mockImplementation(async (input) => {
      parked += 1;
      if (parked === 2) bothParked();
      await opened;
      return original(input);
    });

    const pending = session.patients.map((p) =>
      start(testApp, session.token, p.id).then((res) => res),
    );
    // While two runs hold their reservations, the third request is rejected.
    const first = await Promise.race(pending);
    expect(first.status).toBe(429);
    await twoParked;
    expect((await counter(session.sessionId)).count).toBe(22);

    release();
    const results = await Promise.all(pending);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 429]);
    expect((await counter(session.sessionId)).count).toBe(20);
  });

  it('concurrent reservations through the service admit exactly floor(limit / amount)', async () => {
    const testApp = await app({ EXECUTIONS_PER_SESSION_DAY: '50' });
    const session = await newSession(testApp);
    const quota = testApp.app.get(ExecutionQuotaService);
    const outcomes = await Promise.allSettled(
      Array.from({ length: 10 }, () => quota.reserve(session.sessionId, 11)),
    );
    const admitted = outcomes.filter((o) => o.status === 'fulfilled').length;
    expect(admitted).toBe(4);
    expect((await counter(session.sessionId)).count).toBe(44);
    for (const o of outcomes) {
      if (o.status === 'rejected') {
        expect((o.reason as { getStatus(): number }).getStatus()).toBe(429);
      }
    }
  });
});
