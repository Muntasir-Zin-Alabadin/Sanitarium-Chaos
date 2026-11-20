// Apply Treatment and Reset Patient against PostgreSQL 16 (task 2.17; design 3.8, 4.1 rows
// 14 and 15; Req 17.7, 17.14, 19.7, 19.8, 25.5). Responses are parsed with the strict
// contracts schemas.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  ApplyTreatmentResponse,
  ErrorEnvelope,
  ResetPatientResponse,
  SessionView,
} from '@sanitarium/contracts';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

describeWithDatabase('Treatment and reset endpoints (task 2.17)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  async function newSession(): Promise<{ token: string; sessionId: string; patientIds: string[] }> {
    const token = randomBytes(32).toString('base64url');
    const res = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    expect(res.status).toBe(201);
    const view = SessionView.parse(res.body);
    return { token, sessionId: view.sessionId, patientIds: view.patients.map((p) => p.id) };
  }

  const apply = (token: string, patientId: string, body: object = {}) =>
    request(testApp.server).post(`/patients/${patientId}/treatment`).set(HEADER, token).send(body);
  const reset = (token: string, patientId: string, body: object = {}) =>
    request(testApp.server).post(`/patients/${patientId}/reset`).set(HEADER, token).send(body);
  const errorCode = (res: request.Response): string => ErrorEnvelope.parse(res.body).error.code;

  it('applies once, reports alreadyApplied on repeat, and resets with one ResetEvent', async () => {
    const s = await newSession();
    const patientId = s.patientIds[1]!;

    const first = await apply(s.token, patientId);
    expect(first.status).toBe(200);
    const applied = ApplyTreatmentResponse.parse(first.body);
    expect(applied.alreadyApplied).toBe(false);
    expect(applied.treatment).toMatchObject({ state: 'TREATED', version: 1, resetEpoch: 0 });
    expect(applied.treatment.resolves.length).toBeGreaterThan(0);

    const second = ApplyTreatmentResponse.parse((await apply(s.token, patientId)).body);
    expect(second).toEqual({ ...applied, alreadyApplied: true });
    const row = await db().prisma.treatmentState.findUniqueOrThrow({ where: { patientId } });
    expect(row.treatmentId).not.toBeNull();

    const res = await reset(s.token, patientId);
    expect(res.status).toBe(200);
    const done = ResetPatientResponse.parse(res.body);
    expect(done.alreadyInitial).toBe(false);
    expect(done.treatment).toMatchObject({ state: 'VULNERABLE', version: 2, resetEpoch: 1 });
    expect(done.resetEvent).toMatchObject({
      previousState: 'TREATED',
      previousVersion: 1,
      previousResetEpoch: 0,
    });
    const after = await db().prisma.treatmentState.findUniqueOrThrow({ where: { patientId } });
    expect(after.treatmentId).toBeNull();

    // Reset of a VULNERABLE Patient is a no-op with no ResetEvent (Req 19.7).
    const again = ResetPatientResponse.parse((await reset(s.token, patientId)).body);
    expect(again).toEqual({ alreadyInitial: true, treatment: done.treatment });
    expect(await db().prisma.resetEvent.count({ where: { patientId } })).toBe(1);
  });

  it('answers 409 EXAMINATION_IN_PROGRESS for apply and reset while an Examination is RUNNING', async () => {
    const s = await newSession();
    const patientId = s.patientIds[0]!;
    const { prisma } = db();
    expect((await apply(s.token, patientId)).status).toBe(200);
    // In progress = RUNNING with an unexpired Examination lease (task 3.4).
    const [lease] = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO lease (kind, owner_token, expires_at)
      VALUES ('EXAMINATION'::lease_kind, ${'c'.repeat(32)}, now() + interval '1 hour')
      RETURNING id::text AS id`;
    await prisma.examination.create({
      data: {
        sessionId: s.sessionId,
        patientId,
        clientRequestId: randomUUID(),
        status: 'RUNNING',
        resetEpoch: 0,
        treatmentVersionAtStart: 1,
        leaseId: lease!.id,
      },
    });
    const before = await prisma.treatmentState.findUniqueOrThrow({ where: { patientId } });
    for (const res of [await apply(s.token, patientId), await reset(s.token, patientId)]) {
      expect([res.status, errorCode(res)]).toEqual([409, 'EXAMINATION_IN_PROGRESS']);
    }
    expect(await prisma.treatmentState.findUniqueOrThrow({ where: { patientId } })).toEqual(before);
    expect(await prisma.resetEvent.count({ where: { patientId } })).toBe(0);
    // Other Patients of the Session are not blocked.
    expect((await apply(s.token, s.patientIds[2]!)).status).toBe(200);
    await prisma.$executeRaw`DELETE FROM lease WHERE id = ${lease!.id}::uuid`;
  });

  it('does not block apply and reset on a RUNNING Examination without an unexpired lease', async () => {
    const s = await newSession();
    const patientId = s.patientIds[1]!;
    const { prisma } = db();
    await prisma.examination.create({
      data: {
        sessionId: s.sessionId,
        patientId,
        clientRequestId: randomUUID(),
        status: 'RUNNING',
        resetEpoch: 0,
        treatmentVersionAtStart: 0,
      },
    });
    expect((await apply(s.token, patientId)).status).toBe(200);
    expect((await reset(s.token, patientId)).status).toBe(200);
  });

  it('keeps only the newest 50 ResetEvents per Patient', async () => {
    const s = await newSession();
    const patientId = s.patientIds[2]!;
    const { prisma } = db();
    // 50 older events (created 11 to 60 minutes ago) plus one effective reset.
    for (let i = 0; i < 50; i += 1) {
      await prisma.$executeRaw`
        INSERT INTO reset_event (session_id, patient_id, created_at, previous_state,
                                 previous_version, previous_reset_epoch)
        VALUES (${s.sessionId}::uuid, ${patientId}::uuid,
                now() - make_interval(mins => ${60 - i}), 'TREATED', ${i}, ${i})`;
    }
    const oldest = await prisma.resetEvent.findFirstOrThrow({
      where: { patientId },
      orderBy: { createdAt: 'asc' },
    });
    expect((await apply(s.token, patientId)).status).toBe(200);
    const res = ResetPatientResponse.parse((await reset(s.token, patientId)).body);
    const ids = (await prisma.resetEvent.findMany({ where: { patientId } })).map((e) => e.id);
    expect(ids).toHaveLength(50);
    expect(ids).toContain(res.resetEvent!.id);
    expect(ids).not.toContain(oldest.id);
  });

  it('rejects unknown fields, URLs, bad ids and unknown Patients without writing', async () => {
    const s = await newSession();
    const patientId = s.patientIds[0]!;
    const cases: [request.Test, number, string][] = [
      [apply(s.token, patientId, { state: 'TREATED' }), 400, 'UNKNOWN_FIELD'],
      [reset(s.token, patientId, { url: 'https://example.test' }), 400, 'EXTERNAL_NOT_AVAILABLE'],
      [apply(s.token, 'not-a-uuid'), 400, 'VALIDATION_FAILED'],
      [apply(s.token, randomUUID()), 404, 'NOT_FOUND'],
      [reset(s.token, randomUUID()), 404, 'NOT_FOUND'],
      [
        request(testApp.server).post(`/patients/${patientId}/treatment`).send({}),
        401,
        'SESSION_REQUIRED',
      ],
    ];
    for (const [call, status, code] of cases) {
      const res = await call;
      expect([res.status, errorCode(res)]).toEqual([status, code]);
    }
    const rows = await db().prisma.treatmentState.findMany({ where: { sessionId: s.sessionId } });
    expect(rows.map((r) => [r.state, r.version, r.resetEpoch])).toEqual([
      ['VULNERABLE', 0, 0],
      ['VULNERABLE', 0, 0],
      ['VULNERABLE', 0, 0],
    ]);
  });
});
