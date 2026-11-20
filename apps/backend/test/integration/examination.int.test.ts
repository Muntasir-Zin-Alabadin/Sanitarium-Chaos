// ExaminationOrchestrator and endpoints against PostgreSQL 16 (task 2.16; design 3.11,
// 3.5.6, 3.5.7, 4.1 rows 8 to 11; Req 7.1 to 7.5, 7.9, 7.12, 7.13, 8.1, 14.5, 20.5, 29.6).
// Every response is parsed with its strict contracts schema.
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import {
  ErrorEnvelope,
  ExaminationSummary,
  ExaminationView,
  SessionView,
  type FailureClass,
  type SeedKey,
} from '@sanitarium/contracts';
import request from 'supertest';
import { z } from 'zod';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

/** Classes of the nine fallback tests in the initial (VULNERABLE) state, design 3.5.6. */
const DESIGN_CLASSES: Record<SeedKey, { primary: string; classes: FailureClass[] }> = {
  AUTH_LOGIN: {
    primary: 'NULL_VALUE',
    classes: [
      'VALID_REJECTION',
      'UNEXPECTED_CRASH',
      'VALID_REJECTION',
      'VALID_REJECTION',
      'IMPROPER_VALIDATION',
      'VALID_REJECTION',
      'VALID_REJECTION',
      'SUSPICIOUS_ACCEPTANCE',
      'VALID_REJECTION',
    ],
  },
  LEDGER_TRANSFER: {
    primary: 'NEGATIVE_VALUE',
    classes: [
      'VALID_REJECTION',
      'VALID_REJECTION',
      'VALID_REJECTION',
      'UNEXPECTED_CRASH',
      'IMPROPER_VALIDATION',
      'VALID_REJECTION',
      'VALID_REJECTION',
      'VALID_REJECTION',
      'POTENTIAL_SECURITY_ISSUE',
    ],
  },
  PROFILE_UPDATE: {
    primary: 'MASS_ASSIGNMENT',
    classes: [
      'VALID_REJECTION',
      'VALID_REJECTION',
      'VALID_REJECTION',
      'VALID_REJECTION',
      'VALID_REJECTION',
      'SUSPICIOUS_ACCEPTANCE',
      'VALID_REJECTION',
      'UNEXPECTED_CRASH',
      'SUSPICIOUS_ACCEPTANCE',
    ],
  },
};

interface Session {
  readonly token: string;
  readonly patients: { id: string; seedKey: SeedKey }[];
}

describeWithDatabase('Examination endpoints (task 2.16)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({
      // Enough slots for the concurrent idempotency race (capacity has its own tests).
      config: createTestConfig({ MAX_CONCURRENT_EXAMINATIONS: '4', MAX_ACTIVE_JOBS: '4' }),
      overrides: [{ token: PrismaService, useValue: db().prisma }],
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  afterEach(async () => {
    await db().prisma.$executeRaw`DELETE FROM lease`;
  });

  const leaseCount = (): Promise<number> => db().prisma.lease.count();

  async function newSession(): Promise<Session> {
    const token = randomBytes(32).toString('base64url');
    const res = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    expect(res.status).toBe(201);
    const view = SessionView.parse(res.body);
    return { token, patients: view.patients.map((p) => ({ id: p.id, seedKey: p.seedKey })) };
  }

  function start(token: string, patientId: string, clientRequestId: string = randomUUID()) {
    return request(testApp.server)
      .post('/examinations')
      .set(HEADER, token)
      .send({ patientId, clientRequestId });
  }

  const errorCode = (res: request.Response): string => ErrorEnvelope.parse(res.body).error.code;

  /**
   * A RUNNING row as an in-flight Examination leaves it (no baseline persisted yet), with an
   * unexpired Examination lease held by another owner.
   */
  async function insertRunning(patientId: string, clientRequestId: string) {
    const { prisma } = db();
    const patient = await prisma.patient.findUniqueOrThrow({
      where: { id: patientId },
      select: { sessionId: true },
    });
    const [lease] = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO lease (kind, owner_token, expires_at)
      VALUES ('EXAMINATION'::lease_kind, ${'d'.repeat(32)}, now() + interval '1 hour')
      RETURNING id::text AS id`;
    return prisma.examination.create({
      data: {
        sessionId: patient.sessionId,
        patientId,
        clientRequestId,
        status: 'RUNNING',
        resetEpoch: 0,
        treatmentVersionAtStart: 0,
        leaseId: lease!.id,
      },
      select: { id: true },
    });
  }

  it.each(Object.keys(DESIGN_CLASSES) as SeedKey[])(
    '%s: a full run returns 200 COMPLETED with the design results, and GET returns the same view',
    async (seedKey) => {
      const session = await newSession();
      const patient = session.patients.find((p) => p.seedKey === seedKey)!;
      const res = await start(session.token, patient.id);
      expect(res.status).toBe(200);
      const view = ExaminationView.parse(res.body);

      expect(view.status).toBe('COMPLETED');
      expect(view.patientId).toBe(patient.id);
      expect(view.finishedAt).toBeDefined();
      expect(view.generation).toEqual({
        source: 'DETERMINISTIC_FALLBACK',
        fallbackReason: 'NOT_CONFIGURED',
        discards: [],
      });
      expect([view.plannedCount, view.executedCount, view.notExecutedCount]).toEqual([9, 9, 0]);
      // Baseline first, recorded with its Execution_Mode and Treatment_State (Req 7.1, 7.2).
      expect(view.baseline?.kind).toBe('BASELINE');
      expect(view.baseline?.meta.executionMode).toBe('DIRECT_SERVICE_INVOCATION');
      expect(view.baseline?.meta.treatmentState).toBe('VULNERABLE');
      expect(Date.parse(view.baseline!.createdAt)).toBeLessThanOrEqual(
        Math.min(...view.results.map((r) => Date.parse(r.createdAt))),
      );
      expect(view.testCases.map((tc) => tc.source)).toEqual(
        Array(9).fill('DETERMINISTIC_FALLBACK'),
      );
      expect(view.results.map((r) => r.testCaseId)).toEqual(view.testCases.map((tc) => tc.id));
      expect(view.results.every((r) => r.kind === 'ADVERSARIAL')).toBe(true);
      expect(view.findings.map((f) => f.testCaseId)).toEqual(view.testCases.map((tc) => tc.id));
      expect(view.findings.map((f) => f.failureClass)).toEqual(DESIGN_CLASSES[seedKey].classes);

      const primaries = view.findings.filter((f) => f.isPrimary);
      expect(primaries).toHaveLength(1);
      const primaryCase = view.testCases.find((tc) => tc.id === primaries[0]!.testCaseId)!;
      expect(primaryCase.category).toBe(DESIGN_CLASSES[seedKey].primary);
      expect(primaries[0]!.failureClass).toBe('UNEXPECTED_CRASH');
      expect(view.findings.every((f) => !f.beforeReset)).toBe(true);
      // Both leases were released by their owner (Req 38.10).
      expect(await leaseCount()).toBe(0);

      const again = await request(testApp.server)
        .get(`/examinations/${view.id}`)
        .set(HEADER, session.token);
      expect(again.status).toBe(200);
      expect(ExaminationView.parse(again.body)).toEqual(view);

      const list = await request(testApp.server)
        .get(`/patients/${patient.id}/examinations?limit=5`)
        .set(HEADER, session.token);
      expect(list.status).toBe(200);
      const summaries = z.array(ExaminationSummary).parse(list.body);
      expect(summaries.map((s) => [s.id, s.status])).toEqual([[view.id, 'COMPLETED']]);
    },
  );

  it('a baseline mismatch gives BASELINE_FAILED with no adversarial test; continue then completes', async () => {
    const session = await newSession();
    const patient = session.patients.find((p) => p.seedKey === 'LEDGER_TRANSFER')!;
    // The recorded Expected_Baseline now asks for 200; the Ledger baseline returns 201.
    const { prisma } = db();
    const stored = await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } });
    await prisma.patient.update({
      where: { id: patient.id },
      data: { expectedBaseline: { ...(stored.expectedBaseline as object), status: 200 } },
    });

    const res = await start(session.token, patient.id);
    expect(res.status).toBe(200);
    const failed = ExaminationView.parse(res.body);
    expect(failed.status).toBe('BASELINE_FAILED');
    expect(failed.baseline?.status).toBe(201);
    expect(failed.generation).toBeUndefined();
    expect([failed.testCases, failed.results, failed.findings]).toEqual([[], [], []]);

    const continued = await request(testApp.server)
      .post(`/examinations/${failed.id}/continue`)
      .set(HEADER, session.token)
      .send({});
    expect(continued.status).toBe(200);
    const done = ExaminationView.parse(continued.body);
    expect(done.id).toBe(failed.id);
    expect(done.status).toBe('COMPLETED');
    expect(done.baseline).toEqual(failed.baseline);
    expect(done.results).toHaveLength(9);
    expect(done.findings.filter((f) => f.isPrimary)).toHaveLength(1);

    // Continuation is only for BASELINE_FAILED (Req 20.5).
    const second = await request(testApp.server)
      .post(`/examinations/${failed.id}/continue`)
      .set(HEADER, session.token)
      .send({});
    expect(second.status).toBe(409);
    expect(errorCode(second)).toBe('NOT_BASELINE_FAILED');
  });

  it('a repeated clientRequestId returns the existing Examination (200) and creates no second one', async () => {
    const session = await newSession();
    const patient = session.patients[0]!;
    const clientRequestId = randomUUID();
    // Concurrent first requests race on the unique (session, clientRequestId).
    const responses = await Promise.all(
      [1, 2, 3].map(() => start(session.token, patient.id, clientRequestId)),
    );
    for (const res of responses) expect([200, 202]).toContain(res.status);
    const ids = new Set(responses.map((res) => ExaminationView.parse(res.body).id));
    expect(ids.size).toBe(1);

    const repeat = await start(session.token, patient.id, clientRequestId);
    expect(repeat.status).toBe(200);
    const view = ExaminationView.parse(repeat.body);
    expect(view.status).toBe('COMPLETED');
    expect(ids.has(view.id)).toBe(true);
    expect(await db().prisma.examination.count({ where: { clientRequestId } })).toBe(1);
  });

  it('a repeated clientRequestId of a RUNNING Examination returns 202 with status RUNNING', async () => {
    const session = await newSession();
    const patient = session.patients[1]!;
    const clientRequestId = randomUUID();
    const running = await insertRunning(patient.id, clientRequestId);

    const res = await start(session.token, patient.id, clientRequestId);
    expect(res.status).toBe(202);
    const view = ExaminationView.parse(res.body);
    expect([view.id, view.status]).toEqual([running.id, 'RUNNING']);
    expect(view.baseline).toBeUndefined();
    expect(await db().prisma.examination.count({ where: { patientId: patient.id } })).toBe(1);
  });

  it('a second Examination while one is RUNNING gets 409 EXAMINATION_IN_PROGRESS and no row', async () => {
    const session = await newSession();
    const patient = session.patients[2]!;
    const running = await insertRunning(patient.id, randomUUID());

    const res = await start(session.token, patient.id);
    expect(res.status).toBe(409);
    expect(errorCode(res)).toBe('EXAMINATION_IN_PROGRESS');
    expect(await db().prisma.examination.count({ where: { patientId: patient.id } })).toBe(1);

    // Continue on a RUNNING Examination is rejected the same way.
    const cont = await request(testApp.server)
      .post(`/examinations/${running.id}/continue`)
      .set(HEADER, session.token)
      .send({});
    expect(cont.status).toBe(409);
    expect(errorCode(cont)).toBe('EXAMINATION_IN_PROGRESS');

    // Another Patient of the Session is not blocked.
    const other = await start(session.token, session.patients[0]!.id);
    expect(other.status).toBe(200);
  });

  it('finishes the Examination after the client disconnects (Req 7.12)', async () => {
    const session = await newSession();
    const patient = session.patients[0]!;
    const clientRequestId = randomUUID();

    // Hold the Patient's treatment_state row lock in another connection, so the request is
    // parked inside the RUNNING insert while the client goes away.
    const blocker = new Client({ connectionString: db().database.url });
    await blocker.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT 1 FROM treatment_state WHERE patient_id = $1 FOR UPDATE', [
        patient.id,
      ]);
      const address = testApp.server.address() as AddressInfo | null;
      if (address === null) {
        await new Promise<void>((resolve) => testApp.server.listen(0, '127.0.0.1', resolve));
      }
      const { port } = testApp.server.address() as AddressInfo;
      const body = JSON.stringify({ patientId: patient.id, clientRequestId });
      const req = http.request({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/examinations',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          [HEADER]: session.token,
        },
      });
      req.on('error', () => undefined); // the socket is destroyed on purpose
      req.end(body);

      // Wait until the request waits on the row lock, then disconnect.
      let waiting = 0;
      for (let i = 0; i < 100 && waiting === 0; i += 1) {
        const res = await blocker.query<{ n: string }>(
          "SELECT count(*)::text AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()",
        );
        waiting = Number(res.rows[0]?.n ?? 0);
        if (waiting === 0) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(waiting).toBeGreaterThan(0);
      req.destroy();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await blocker.query('COMMIT');
    } finally {
      await blocker.end();
    }

    const { prisma } = db();
    let status: string | undefined;
    for (let i = 0; i < 100 && status !== 'COMPLETED'; i += 1) {
      const row = await prisma.examination.findFirst({
        where: { clientRequestId },
        select: { status: true },
      });
      status = row?.status;
      if (status !== 'COMPLETED') await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(status).toBe('COMPLETED');
    expect(await prisma.finding.count({ where: { patientId: patient.id } })).toBe(9);
  });

  it('rejects invalid input with 400 and unknown or foreign ids with 404, writing nothing', async () => {
    const session = await newSession();
    const patientId = session.patients[0]!.id;
    const cases: [request.Test, number, string][] = [
      [
        request(testApp.server)
          .post('/examinations')
          .set(HEADER, session.token)
          .send({ patientId, clientRequestId: randomUUID(), payload: {} }),
        400,
        'UNKNOWN_FIELD',
      ],
      [
        request(testApp.server)
          .post('/examinations')
          .set(HEADER, session.token)
          .send({ patientId, clientRequestId: randomUUID(), url: 'https://example.test' }),
        400,
        'EXTERNAL_NOT_AVAILABLE',
      ],
      [
        request(testApp.server)
          .post('/examinations')
          .set(HEADER, session.token)
          .send({ patientId: 'not-a-uuid', clientRequestId: randomUUID() }),
        400,
        'VALIDATION_FAILED',
      ],
      [
        request(testApp.server)
          .post('/examinations')
          .set(HEADER, session.token)
          .send({ patientId }),
        400,
        'VALIDATION_FAILED',
      ],
      [start(session.token, randomUUID()), 404, 'NOT_FOUND'],
      [
        request(testApp.server).get(`/examinations/${randomUUID()}`).set(HEADER, session.token),
        404,
        'NOT_FOUND',
      ],
      [
        request(testApp.server).get('/examinations/nope').set(HEADER, session.token),
        400,
        'VALIDATION_FAILED',
      ],
      [
        request(testApp.server)
          .post(`/examinations/${randomUUID()}/continue`)
          .set(HEADER, session.token)
          .send({}),
        404,
        'NOT_FOUND',
      ],
      [
        request(testApp.server)
          .get(`/patients/${patientId}/examinations?limit=11`)
          .set(HEADER, session.token),
        400,
        'VALIDATION_FAILED',
      ],
      [
        request(testApp.server)
          .get(`/patients/${patientId}/examinations?other=1`)
          .set(HEADER, session.token),
        400,
        'UNKNOWN_FIELD',
      ],
      [
        request(testApp.server)
          .get(`/patients/${randomUUID()}/examinations`)
          .set(HEADER, session.token),
        404,
        'NOT_FOUND',
      ],
      [
        request(testApp.server)
          .post('/examinations')
          .send({ patientId, clientRequestId: randomUUID() }),
        401,
        'SESSION_REQUIRED',
      ],
    ];
    for (const [call, status, code] of cases) {
      const res = await call;
      expect([res.status, errorCode(res)]).toEqual([status, code]);
    }
    expect(await db().prisma.examination.count({ where: { patientId } })).toBe(0);
  });
});
