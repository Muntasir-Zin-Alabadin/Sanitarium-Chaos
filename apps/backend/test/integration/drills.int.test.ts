// Phase 3 integration drills against PostgreSQL 16 (task 3.16; design 8.4; Req 32.2, 32.10,
// 32.11, 38.7, 38.19, 38.23, 38.25).
//
// Only the drills that no earlier test covers live here; docs/handoff.md maps every drill
// of task 3.16 and testing.md to the test that covers it.
//
// - Restart drill: a real Examination is parked in one Nest app whose process timers never
//   fire (a frozen or crashed process: no renewal, no deadline). A fresh Nest testing module
//   on the same database is the restarted process. Lease expiry follows database time with
//   a short configured TTL; no clock is mocked.
// - Rejections on the real routes carry the CORS headers (401, 413, 429, 503) and the limit
//   metadata shape `{ scope, name, store, limit, windowSeconds }`.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  ExaminationView,
  LimitInfo,
  SessionView,
  type SeedKey,
} from '@sanitarium/contracts';
import request from 'supertest';
import { DemoLabExecutor } from '../../src/demo-lab/demo-lab.executor';
import { RUN_TIMERS } from '../../src/examination/examination-run';
import { ManualTimers } from '../../src/examination/manual-timers.fixture';
import { OrphanInterruptionService } from '../../src/examination/orphan-interruption.service';
import { TestGenerator } from '../../src/generation/test-generator';
import { LeaseService, type LeaseHandle } from '../../src/lease/lease.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type ProviderOverride, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const ORIGIN = 'http://localhost:3000';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A 5 s lease TTL that satisfies the startup invariants (design 3.9). Long enough for the
 * restarted app to boot and observe the lease while it is still live, short enough to wait
 * for its expiry in database time.
 */
const SHORT_TTL_ENV = {
  LEASE_TTL_MS: '5000',
  LEASE_RENEW_INTERVAL_MS: '2000',
  LEASE_RENEW_TIMEOUT_MS: '1000',
  EXAM_MAX_MS: '4000',
  JOB_MAX_MS: '4000',
  FINALIZE_GRACE_MS: '500',
  GEMINI_TIMEOUT_MS: '1000',
  EXEC_RESERVE_MS: '1000',
  AUTOPSY_MAX_MS: '1200',
} as const;

interface Session {
  readonly token: string;
  readonly sessionId: string;
  readonly patients: { id: string; seedKey: SeedKey }[];
}

function expectCors(res: request.Response): void {
  expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
  expect(res.headers['access-control-expose-headers']).toBe('Retry-After, X-Request-Id');
  expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  expect(res.headers.vary).toMatch(/\bOrigin\b/);
}

/** Status, code, CORS headers and request id of an error response. */
function expectRejection(res: request.Response, status: number, code: string): ErrorEnvelope {
  expect(res.status).toBe(status);
  const envelope = ErrorEnvelope.parse(res.body);
  expect(envelope.error.code).toBe(code);
  expect(envelope.requestId).toBe(res.headers['x-request-id']);
  expectCors(res);
  return envelope;
}

/** The limit metadata shape (Req 38.11, 38.25) and its Retry-After header. */
function expectLimit(res: request.Response, envelope: ErrorEnvelope): LimitInfo {
  const limit = LimitInfo.parse(envelope.error.limit);
  const keys = Object.keys(limit).sort();
  const base = ['limit', 'name', 'scope', 'store', 'windowSeconds'];
  expect(keys).toEqual(
    limit.name === 'session_execution_quota' ? [...base, 'remaining', 'resetsAt'].sort() : base,
  );
  expect(envelope.error.retryAfterSeconds).toBeDefined();
  expect(res.headers['retry-after']).toBe(String(envelope.error.retryAfterSeconds));
  return limit;
}

describeWithDatabase('Phase 3 integration drills (task 3.16)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaService => db().prisma as unknown as PrismaService;
  const apps: TestApp[] = [];

  async function app(
    overrides: Record<string, string> = {},
    providers: readonly ProviderOverride[] = [],
  ): Promise<TestApp> {
    const testApp = await createTestApp({
      config: createTestConfig(overrides),
      overrides: [{ token: PrismaService, useValue: db().prisma }, ...providers],
    });
    await testApp.app.get(OrphanInterruptionService).startupInterruption;
    await testApp.app.get(LeaseService).startupReclaim;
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

  const start = (testApp: TestApp, token: string, patientId: string, clientRequestId: string) =>
    request(testApp.server)
      .post('/examinations')
      .set(HEADER, token)
      .set('Origin', ORIGIN)
      .send({ patientId, clientRequestId });

  const getExam = (testApp: TestApp, token: string, id: string) =>
    request(testApp.server).get(`/examinations/${id}`).set(HEADER, token);

  /** Whether a lease row exists and is unexpired by database time. */
  async function leaseLive(id: string): Promise<boolean> {
    const rows = await prisma().$queryRaw<{ live: boolean }[]>`
      SELECT expires_at > now() AS live FROM lease WHERE id = ${id}::uuid`;
    return rows[0]?.live === true;
  }

  it('restart drill: a RUNNING Examination becomes INTERRUPTED after the TTL; its lease and quota persist', async () => {
    // The old process: its timers never fire, so it never renews or hits a deadline.
    const frozenTimers = new ManualTimers();
    const limits = { MAX_CONCURRENT_EXAMINATIONS: '1', MAX_ACTIVE_JOBS: '1' };
    const old = await app({ ...SHORT_TTL_ENV, ...limits }, [
      { token: RUN_TIMERS, useValue: frozenTimers },
    ]);
    const session = await newSession(old);
    const [patient, other] = session.patients;
    const generator = old.app.get(TestGenerator);
    const original = generator.generate.bind(generator);
    let reached!: () => void;
    const parked = new Promise<void>((resolve) => (reached = resolve));
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    jest.spyOn(generator, 'generate').mockImplementation(async (input) => {
      reached();
      await opened;
      return original(input);
    });

    const clientRequestId = randomUUID();
    const pending = start(old, session.token, patient!.id, clientRequestId).then((res) => res);
    await parked;
    const exam = await prisma().examination.findFirstOrThrow({
      where: { clientRequestId },
      select: { id: true, status: true, leaseId: true },
    });
    expect(exam.status).toBe('RUNNING');
    const leaseId = exam.leaseId!;
    expect(await leaseLive(leaseId)).toBe(true);

    // The restarted process: a fresh Nest testing module on the same database.
    const restarted = await app(limits);
    expect(await leaseLive(leaseId)).toBe(true);

    // While the lease is live the Examination stays RUNNING, a repeat of its
    // clientRequestId gets 202, the slot stays taken and the reservation stays counted.
    const read = await getExam(restarted, session.token, exam.id);
    const repeat = await start(restarted, session.token, patient!.id, clientRequestId);
    const blocked = await start(restarted, session.token, other!.id, randomUUID());
    const quota = SessionView.parse(
      (await request(restarted.server).get('/session').set(HEADER, session.token)).body,
    ).quota;
    if (await leaseLive(leaseId)) {
      expect(ExaminationView.parse(read.body).status).toBe('RUNNING');
      expect(repeat.status).toBe(202);
      expect(ExaminationView.parse(repeat.body)).toMatchObject({ id: exam.id, status: 'RUNNING' });
      const envelope = expectRejection(blocked, 503, 'CAPACITY');
      expect(expectLimit(blocked, envelope)).toEqual({
        scope: 'global',
        name: 'examination_slots',
        store: 'database',
        limit: 1,
        windowSeconds: 0,
      });
      // Baseline plus the Examination's reservation of 1 + MAX_CASES (Req 11.4).
      expect(quota.executionsRemaining).toBe(restarted.config.EXECUTIONS_PER_SESSION_DAY - 11);
    } else {
      throw new Error('the lease expired before the restarted app observed it; raise the TTL');
    }

    // After the TTL by database time, a read on the restarted app interrupts the orphan.
    let view = ExaminationView.parse(read.body);
    for (let i = 0; i < 200 && view.status === 'RUNNING'; i += 1) {
      await sleep(50);
      view = ExaminationView.parse((await getExam(restarted, session.token, exam.id)).body);
    }
    expect([view.status, view.abortReason]).toEqual(['INTERRUPTED', 'lease_expired']);
    expect(await leaseLive(leaseId)).toBe(false);
    const again = await start(restarted, session.token, patient!.id, clientRequestId);
    expect(again.status).toBe(200);
    expect(ExaminationView.parse(again.body).status).toBe('INTERRUPTED');

    // The expired lease is reclaimed lazily: the restarted app runs an Examination.
    const fresh = await start(restarted, session.token, other!.id, randomUUID());
    expect(fresh.status).toBe(200);
    expect(ExaminationView.parse(fresh.body).status).toBe('COMPLETED');

    // The old process wakes up. It cannot change the terminal Examination or write into it.
    open();
    await pending;
    const row = await prisma().examination.findUniqueOrThrow({ where: { id: exam.id } });
    expect([row.status, row.abortReason]).toEqual(['INTERRUPTED', 'lease_expired']);
    expect([row.plannedCount, row.executedCount, row.notExecutedCount]).toEqual([0, 0, 0]);
    expect(await prisma().testCase.count({ where: { examinationId: exam.id } })).toBe(0);
    expect(
      await prisma().executionResult.count({
        where: { examinationId: exam.id, kind: 'ADVERSARIAL' },
      }),
    ).toBe(0);
    expect(await prisma().lease.count()).toBe(0);
  }, 60_000);

  it('restart drill: a run parked at the baseline and woken after the interruption writes no baseline result', async () => {
    const old = await app(SHORT_TTL_ENV, [{ token: RUN_TIMERS, useValue: new ManualTimers() }]);
    const session = await newSession(old);
    const patient = session.patients[0]!;
    const executor = old.app.get(DemoLabExecutor);
    const original = executor.execute.bind(executor);
    let reached!: () => void;
    const parked = new Promise<void>((resolve) => (reached = resolve));
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    jest.spyOn(executor, 'execute').mockImplementation(async (req, context) => {
      if (req.kind === 'BASELINE') {
        reached();
        await opened;
      }
      return original(req, context);
    });

    const clientRequestId = randomUUID();
    const pending = start(old, session.token, patient.id, clientRequestId).then((res) => res);
    await parked;
    const exam = await prisma().examination.findFirstOrThrow({
      where: { clientRequestId },
      select: { id: true },
    });

    // The restarted process interrupts the orphan once its lease expired by database time.
    const restarted = await app();
    let view = ExaminationView.parse((await getExam(restarted, session.token, exam.id)).body);
    for (let i = 0; i < 200 && view.status === 'RUNNING'; i += 1) {
      await sleep(50);
      view = ExaminationView.parse((await getExam(restarted, session.token, exam.id)).body);
    }
    expect([view.status, view.abortReason]).toEqual(['INTERRUPTED', 'lease_expired']);

    // The old process wakes up inside the baseline execution: nothing is written.
    open();
    const res = await pending;
    expect(res.status).toBe(200);
    expect(ExaminationView.parse(res.body).status).toBe('INTERRUPTED');
    const row = await prisma().examination.findUniqueOrThrow({ where: { id: exam.id } });
    expect([row.status, row.abortReason]).toEqual(['INTERRUPTED', 'lease_expired']);
    expect(await prisma().executionResult.count({ where: { examinationId: exam.id } })).toBe(0);
    expect(await prisma().testCase.count({ where: { examinationId: exam.id } })).toBe(0);
    expect(await prisma().lease.count()).toBe(0);
  }, 60_000);

  it('rejections on the real routes carry CORS headers and the limit metadata shape', async () => {
    const testApp = await app({ MAX_CONCURRENT_EXAMINATIONS: '1', MAX_ACTIVE_JOBS: '1' });
    const session = await newSession(testApp);
    const patientId = session.patients[0]!.id;
    const leases = testApp.app.get(LeaseService);

    // 401 SESSION_REQUIRED and SESSION_EXPIRED.
    expectRejection(
      await request(testApp.server).get('/session').set('Origin', ORIGIN),
      401,
      'SESSION_REQUIRED',
    );
    const expired = await newSession(testApp);
    await prisma().$executeRaw`
      UPDATE session SET expires_at = now() - interval '1 second'
      WHERE id = ${expired.sessionId}::uuid`;
    expectRejection(
      await request(testApp.server)
        .get('/patients')
        .set(HEADER, expired.token)
        .set('Origin', ORIGIN),
      401,
      'SESSION_EXPIRED',
    );

    // 413 on POST /examinations.
    const big = await request(testApp.server)
      .post('/examinations')
      .set(HEADER, session.token)
      .set('Origin', ORIGIN)
      .set('Content-Type', 'application/json')
      .send(
        JSON.stringify({ patientId, clientRequestId: randomUUID(), pad: 'x'.repeat(16 * 1024) }),
      );
    expectRejection(big, 413, 'PAYLOAD_TOO_LARGE');

    // 503 CAPACITY: no Examination slot.
    const examLease = (await leases.acquire('EXAMINATION')) as LeaseHandle;
    const noSlot = await start(testApp, session.token, patientId, randomUUID());
    expect(expectLimit(noSlot, expectRejection(noSlot, 503, 'CAPACITY'))).toEqual({
      scope: 'global',
      name: 'examination_slots',
      store: 'database',
      limit: 1,
      windowSeconds: 0,
    });
    await leases.release(examLease);

    // 503 CAPACITY: no job slot.
    const jobLease = (await leases.acquire('JOB')) as LeaseHandle;
    const noJob = await start(testApp, session.token, patientId, randomUUID());
    expect(expectLimit(noJob, expectRejection(noJob, 503, 'CAPACITY'))).toEqual({
      scope: 'global',
      name: 'active_jobs',
      store: 'database',
      limit: 1,
      windowSeconds: 0,
    });
    await leases.release(jobLease);

    // 429 RATE_LIMITED: per-Session execution quota.
    const limit = testApp.config.EXECUTIONS_PER_SESSION_DAY;
    await prisma().session.update({
      where: { id: session.sessionId },
      data: { execCount: limit - 10 },
    });
    const quota = await start(testApp, session.token, patientId, randomUUID());
    const quotaLimit = expectLimit(quota, expectRejection(quota, 429, 'RATE_LIMITED'));
    expect(quotaLimit).toMatchObject({
      scope: 'session',
      name: 'session_execution_quota',
      store: 'database',
      limit,
      remaining: 10,
    });
    expect(await prisma().examination.count({ where: { patientId } })).toBe(0);
  });
});
