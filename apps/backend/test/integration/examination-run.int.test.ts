// Examination run controller against PostgreSQL 16 (task 3.4; design 3.11, 3.13; Req 7.7,
// 11.9, 11.10, 17.14, 19.8, 38.2, 38.4, 38.7, 38.10, 38.14, 38.15).
//
// Process timers (deadlines, renewal ticks) run on a manual clock injected through
// RUN_TIMERS; leases and their expiry stay in the database (testing steering). Delays are
// injected by wrapping DemoLabExecutor.execute or TestGenerator.generate with a gate that
// calls through to the original once it opens.
import { randomBytes, randomUUID } from 'node:crypto';
import { ErrorEnvelope, ExaminationView, SessionView, type SeedKey } from '@sanitarium/contracts';
import request from 'supertest';
import { DemoLabExecutor } from '../../src/demo-lab/demo-lab.executor';
import { RUN_TIMERS } from '../../src/examination/examination-run';
import { OrphanInterruptionService } from '../../src/examination/orphan-interruption.service';
import { TestGenerator } from '../../src/generation/test-generator';
import { LeaseService, type LeaseHandle } from '../../src/lease/lease.service';
import type { Logger } from 'pino';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ManualTimers } from '../../src/examination/manual-timers.fixture';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const silentLogger = { info: () => undefined, warn: () => undefined } as unknown as Logger;

/**
 * Deadline tests: the first renewal tick (50 s) comes after both deadlines, so advancing
 * the manual clock never fires a renewal whose database call is still in flight.
 */
const DEADLINE_ENV = {
  LEASE_RENEW_INTERVAL_MS: '50000',
  EXAM_MAX_MS: '40000',
  JOB_MAX_MS: '30000',
} as const;

/** Renewal test: two ticks (20 s, 40 s) before the job deadline (60 s). */
const RENEWAL_ENV = { LEASE_RENEW_INTERVAL_MS: '20000' } as const;

interface Gate {
  readonly hit: Promise<void>;
  reached(): void;
  open(): void;
  readonly opened: Promise<void>;
}

function gate(): Gate {
  let reached!: () => void;
  let open!: () => void;
  const hit = new Promise<void>((resolve) => (reached = resolve));
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { hit, reached, open, opened };
}

interface Session {
  readonly token: string;
  readonly sessionId: string;
  readonly patients: { id: string; seedKey: SeedKey }[];
}

describeWithDatabase('Examination run controller (task 3.4)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaService => db().prisma as unknown as PrismaService;
  const apps: TestApp[] = [];

  async function app(overrides: Record<string, string> = {}, timers?: ManualTimers) {
    const testApp = await createTestApp({
      config: createTestConfig(overrides),
      overrides: [
        { token: PrismaService, useValue: db().prisma },
        ...(timers === undefined ? [] : [{ token: RUN_TIMERS, useValue: timers }]),
      ],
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

  const getExam = (testApp: TestApp, token: string, id: string) =>
    request(testApp.server).get(`/examinations/${id}`).set(HEADER, token);

  const leaseCount = (): Promise<number> => prisma().lease.count();

  /** Parks the n-th ADVERSARIAL execution at the gate (call-through afterwards). */
  function gateAdversarial(testApp: TestApp, n: number, g: Gate): void {
    const executor = testApp.app.get(DemoLabExecutor);
    const original = executor.execute.bind(executor);
    let seen = 0;
    jest.spyOn(executor, 'execute').mockImplementation(async (req, ctx) => {
      if (req.kind === 'ADVERSARIAL') {
        seen += 1;
        if (seen === n) {
          g.reached();
          await g.opened;
        }
      }
      return original(req, ctx);
    });
  }

  it('aborts at EXAM_MAX_MS: ABORTED_TIMEOUT, baseline kept, nothing executed, leases released, timers cleared', async () => {
    const timers = new ManualTimers();
    const testApp = await app(DEADLINE_ENV, timers);
    const session = await newSession(testApp);
    const generator = testApp.app.get(TestGenerator);
    const original = generator.generate.bind(generator);
    const g = gate();
    jest.spyOn(generator, 'generate').mockImplementation(async (input) => {
      g.reached();
      await g.opened;
      return original(input);
    });

    const pending = start(testApp, session.token, session.patients[0]!.id).then((res) => res);
    await g.hit;
    timers.advance(testApp.config.EXAM_MAX_MS);
    const res = await pending;
    g.open();

    expect(res.status).toBe(200);
    const view = ExaminationView.parse(res.body);
    expect([view.status, view.abortReason]).toEqual(['ABORTED_TIMEOUT', 'time_limit']);
    expect(view.baseline?.kind).toBe('BASELINE');
    expect([view.plannedCount, view.executedCount, view.notExecutedCount]).toEqual([0, 0, 0]);
    expect(view.testCases).toEqual([]);
    expect(await leaseCount()).toBe(0);
    expect(timers.size).toBe(0);
  });

  it('aborts the TestRun at JOB_MAX_MS: completed results kept, the rest NOT_EXECUTED', async () => {
    const timers = new ManualTimers();
    const testApp = await app(DEADLINE_ENV, timers);
    const session = await newSession(testApp);
    const g = gate();
    gateAdversarial(testApp, 3, g);

    const pending = start(testApp, session.token, session.patients[1]!.id).then((res) => res);
    await g.hit;
    // Both leases are held in the database while the run is parked.
    expect(await leaseCount()).toBe(2);
    timers.advance(testApp.config.JOB_MAX_MS);
    const res = await pending;
    g.open();

    expect(res.status).toBe(200);
    const view = ExaminationView.parse(res.body);
    expect([view.status, view.abortReason]).toEqual(['ABORTED_TIMEOUT', 'job_time_limit']);
    expect([view.plannedCount, view.executedCount, view.notExecutedCount]).toEqual([9, 2, 7]);
    expect(view.results).toHaveLength(2);
    expect(view.findings).toHaveLength(2);
    expect(view.testCases).toHaveLength(9);
    const executed = await prisma().testCase.count({
      where: { examinationId: view.id, executed: true },
    });
    expect(executed).toBe(2);
    expect(await leaseCount()).toBe(0);
    expect(timers.size).toBe(0);

    // A later read does not change the terminal Examination.
    const again = ExaminationView.parse((await getExam(testApp, session.token, view.id)).body);
    expect(again).toEqual(view);
  });

  it('renews the leases in the database each tick and interrupts the run when a lease is lost', async () => {
    const timers = new ManualTimers();
    const testApp = await app(RENEWAL_ENV, timers);
    const session = await newSession(testApp);
    const g = gate();
    gateAdversarial(testApp, 1, g);

    const pending = start(testApp, session.token, session.patients[2]!.id).then((res) => res);
    await g.hit;
    const before = await prisma().lease.findMany({ orderBy: { kind: 'asc' } });
    expect(before.map((l) => l.kind)).toEqual(['EXAMINATION', 'JOB']);

    await sleep(20); // so that now() moves on in the database
    timers.advance(testApp.config.LEASE_RENEW_INTERVAL_MS);
    let renewed = false;
    for (let i = 0; i < 100 && !renewed; i += 1) {
      const rows = await prisma().lease.findMany({ orderBy: { kind: 'asc' } });
      renewed = rows.every((row, j) => row.expiresAt > before[j]!.expiresAt);
      if (!renewed) await sleep(20);
    }
    expect(renewed).toBe(true);

    // Another process reclaimed the Examination lease: the next renewal finds zero rows.
    await prisma().$executeRaw`DELETE FROM lease WHERE kind = 'EXAMINATION'::lease_kind`;
    timers.advance(testApp.config.LEASE_RENEW_INTERVAL_MS);
    const res = await pending;
    g.open();

    const view = ExaminationView.parse(res.body);
    expect([view.status, view.abortReason]).toEqual(['INTERRUPTED', 'lease_lost']);
    expect([view.executedCount, view.notExecutedCount]).toEqual([0, 9]);
    expect(await leaseCount()).toBe(0);
    expect(timers.size).toBe(0);
  });

  it('answers 503 CAPACITY with Retry-After and writes nothing when no Examination slot is free', async () => {
    const testApp = await app({ MAX_CONCURRENT_EXAMINATIONS: '1' });
    const session = await newSession(testApp);
    const held = (await testApp.app.get(LeaseService).acquire('EXAMINATION')) as LeaseHandle;

    const res = await start(testApp, session.token, session.patients[0]!.id);
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('30');
    const body = ErrorEnvelope.parse(res.body).error;
    expect(body.code).toBe('CAPACITY');
    expect(body.limit).toEqual({
      scope: 'global',
      name: 'examination_slots',
      store: 'database',
      limit: 1,
      windowSeconds: 0,
    });
    expect(await prisma().examination.count({ where: { sessionId: session.sessionId } })).toBe(0);
    expect((await prisma().lease.findMany()).map((l) => l.id)).toEqual([held.id]);
  });

  it('job slots full: 503 CAPACITY, the Examination lease is released and no RUNNING row remains (Req 38.4)', async () => {
    const testApp = await app({ MAX_CONCURRENT_EXAMINATIONS: '1', MAX_ACTIVE_JOBS: '1' });
    const session = await newSession(testApp);
    const leases = testApp.app.get(LeaseService);
    const job = (await leases.acquire('JOB')) as LeaseHandle;
    const patientId = session.patients[0]!.id;

    const res = await start(testApp, session.token, patientId);
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('30');
    const body = ErrorEnvelope.parse(res.body).error;
    expect([body.code, body.limit?.name, body.limit?.limit]).toEqual([
      'CAPACITY',
      'active_jobs',
      1,
    ]);
    expect(await prisma().examination.count({ where: { patientId } })).toBe(0);
    expect((await prisma().lease.findMany()).map((l) => l.id)).toEqual([job.id]);

    // The Examination slot is free again: once a job slot frees up, an Examination runs.
    await leases.release(job);
    const ok = await start(testApp, session.token, patientId);
    expect(ok.status).toBe(200);
    expect(ExaminationView.parse(ok.body).status).toBe('COMPLETED');
    expect(await leaseCount()).toBe(0);
  });

  it('job slots full on continue: 503 and the Examination is BASELINE_FAILED again', async () => {
    const testApp = await app({ MAX_ACTIVE_JOBS: '1' });
    const session = await newSession(testApp);
    const patient = session.patients.find((p) => p.seedKey === 'LEDGER_TRANSFER')!;
    const stored = await prisma().patient.findUniqueOrThrow({ where: { id: patient.id } });
    await prisma().patient.update({
      where: { id: patient.id },
      data: { expectedBaseline: { ...(stored.expectedBaseline as object), status: 200 } },
    });
    const failed = ExaminationView.parse((await start(testApp, session.token, patient.id)).body);
    expect(failed.status).toBe('BASELINE_FAILED');

    const job = (await testApp.app.get(LeaseService).acquire('JOB')) as LeaseHandle;
    const res = await request(testApp.server)
      .post(`/examinations/${failed.id}/continue`)
      .set(HEADER, session.token)
      .send({});
    expect(res.status).toBe(503);
    expect(ErrorEnvelope.parse(res.body).error.limit?.name).toBe('active_jobs');
    const row = await prisma().examination.findUniqueOrThrow({ where: { id: failed.id } });
    expect(row.status).toBe('BASELINE_FAILED');
    expect((await prisma().lease.findMany()).map((l) => l.id)).toEqual([job.id]);
  });

  it('an orphan becomes INTERRUPTED once its lease expires by database time; until then it blocks treatment', async () => {
    const testApp = await app();
    const session = await newSession(testApp);
    const patientId = session.patients[0]!.id;
    // A lease with a short TTL held by "another process" that never renews it.
    const shortLeases = new LeaseService(
      prisma(),
      createTestConfig({
        LEASE_TTL_MS: '400',
        LEASE_RENEW_INTERVAL_MS: '150',
        LEASE_RENEW_TIMEOUT_MS: '100',
        EXAM_MAX_MS: '300',
        JOB_MAX_MS: '300',
        FINALIZE_GRACE_MS: '50',
        GEMINI_TIMEOUT_MS: '100',
        EXEC_RESERVE_MS: '100',
        AUTOPSY_MAX_MS: '150',
      }),
      silentLogger,
    );
    const lease = (await shortLeases.acquire('EXAMINATION')) as LeaseHandle;
    const exam = await prisma().examination.create({
      data: {
        sessionId: session.sessionId,
        patientId,
        clientRequestId: randomUUID(),
        status: 'RUNNING',
        resetEpoch: 0,
        treatmentVersionAtStart: 0,
        leaseId: lease.id,
      },
      select: { id: true },
    });

    const live = ExaminationView.parse((await getExam(testApp, session.token, exam.id)).body);
    expect(live.status).toBe('RUNNING');
    const blocked = await request(testApp.server)
      .post(`/patients/${patientId}/treatment`)
      .set(HEADER, session.token)
      .send({});
    expect([blocked.status, ErrorEnvelope.parse(blocked.body).error.code]).toEqual([
      409,
      'EXAMINATION_IN_PROGRESS',
    ]);

    let view = live;
    for (let i = 0; i < 100 && view.status === 'RUNNING'; i += 1) {
      await sleep(50);
      view = ExaminationView.parse((await getExam(testApp, session.token, exam.id)).body);
    }
    expect([view.status, view.abortReason]).toEqual(['INTERRUPTED', 'lease_expired']);
    expect(view.finishedAt).toBeDefined();
    const treated = await request(testApp.server)
      .post(`/patients/${patientId}/treatment`)
      .set(HEADER, session.token)
      .send({});
    expect(treated.status).toBe(200);
  });

  it('a new Examination interrupts an orphan of the Patient first, and startup interrupts orphans', async () => {
    const testApp = await app();
    const session = await newSession(testApp);
    const patientId = session.patients[1]!.id;
    const orphan = (clientRequestId: string) =>
      prisma().examination.create({
        data: {
          sessionId: session.sessionId,
          patientId,
          clientRequestId,
          status: 'RUNNING',
          resetEpoch: 0,
          treatmentVersionAtStart: 0,
        },
        select: { id: true },
      });

    const first = await orphan(randomUUID());
    const res = await start(testApp, session.token, patientId);
    expect(res.status).toBe(200);
    expect(ExaminationView.parse(res.body).status).toBe('COMPLETED');
    const firstRow = await prisma().examination.findUniqueOrThrow({ where: { id: first.id } });
    expect([firstRow.status, firstRow.abortReason]).toEqual(['INTERRUPTED', 'lease_expired']);

    // Startup after a restart: a fresh app (same database) interrupts the orphan.
    const second = await orphan(randomUUID());
    await app();
    const secondRow = await prisma().examination.findUniqueOrThrow({ where: { id: second.id } });
    expect(secondRow.status).toBe('INTERRUPTED');
  });
});
