// Session and Patient endpoints against PostgreSQL 16 (task 1.11; design 3.4, 4.1 rows 3
// to 7; Req 2.3 to 2.7, 3.5, 5.1, 5.5, 5.10, 6.1 to 6.4, 6.9, 20.1, 20.2, 20.3, 25.8).
// Expiry is forced with database time (`now() - interval`), never a process clock.
import {
  ErrorEnvelope,
  generateSessionToken,
  PatientDetail,
  PatientView,
  SessionView,
} from '@sanitarium/contracts';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { hashSessionToken } from '../../src/session/session-token-hash';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const UNKNOWN_PATIENT = '6f1c2a7e-8f4b-4c1d-9a2e-3b5c7d9e1f20';

function expectError(res: request.Response, status: number, code: string): ErrorEnvelope {
  expect(res.status).toBe(status);
  const envelope = ErrorEnvelope.parse(res.body);
  expect(envelope.error.code).toBe(code);
  return envelope;
}

describeWithDatabase('Session and Patient endpoints', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const createSession = (token: string) =>
    request(testApp.server).post('/sessions').set(HEADER, token).send({});

  async function newSession(): Promise<{ token: string; view: SessionView }> {
    const token = generateSessionToken();
    const res = await createSession(token);
    expect(res.status).toBe(201);
    return { token, view: SessionView.parse(res.body) };
  }

  async function rowCounts(sessionId: string) {
    const { prisma } = db();
    return {
      patients: await prisma.patient.count({ where: { sessionId } }),
      treatments: await prisma.treatmentState.count({ where: { sessionId } }),
    };
  }

  it('creates a Session with exactly three seeded Patients, each VULNERABLE (201)', async () => {
    const { token, view } = await newSession();
    expect(view.created).toBe(true);
    expect(view.patients.map((p) => p.seedKey)).toEqual([
      'AUTH_LOGIN',
      'LEDGER_TRANSFER',
      'PROFILE_UPDATE',
    ]);
    for (const patient of view.patients) {
      expect(patient.treatment).toMatchObject({ state: 'VULNERABLE', version: 0, resetEpoch: 0 });
      expect(patient.framework).toBe('NestJS');
    }
    expect(view.quota.executionsRemaining).toBe(testApp.config.EXECUTIONS_PER_SESSION_DAY);
    expect(await rowCounts(view.sessionId)).toEqual({ patients: 3, treatments: 3 });

    // Only the hash is stored (Req 20.3).
    const row = await db().prisma.session.findUniqueOrThrow({ where: { id: view.sessionId } });
    expect(row.tokenHash).toBe(hashSessionToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it('resumes an existing Session with 200, the same ids and zero new rows', async () => {
    const { token, view } = await newSession();
    for (let i = 0; i < 2; i += 1) {
      const res = await createSession(token);
      expect(res.status).toBe(200);
      const again = SessionView.parse(res.body);
      expect(again.created).toBe(false);
      expect(again.sessionId).toBe(view.sessionId);
      expect(again.patients.map((p) => p.id)).toEqual(view.patients.map((p) => p.id));
    }
    expect(await rowCounts(view.sessionId)).toEqual({ patients: 3, treatments: 3 });

    const current = await request(testApp.server).get('/session').set(HEADER, token);
    expect(current.status).toBe(200);
    expect(SessionView.parse(current.body)).toMatchObject({
      sessionId: view.sessionId,
      created: false,
    });
  });

  it('answers 400 for a malformed token and 401 SESSION_REQUIRED without one', async () => {
    expectError(
      await request(testApp.server).get('/patients').set(HEADER, 'not-a-token'),
      400,
      'MALFORMED_SESSION_TOKEN',
    );
    expectError(await request(testApp.server).get('/patients'), 401, 'SESSION_REQUIRED');
    expectError(await request(testApp.server).get('/session'), 401, 'SESSION_REQUIRED');
  });

  it('answers 401 SESSION_EXPIRED for an unknown token', async () => {
    const token = generateSessionToken();
    expectError(
      await request(testApp.server).get('/patients').set(HEADER, token),
      401,
      'SESSION_EXPIRED',
    );
    expectError(
      await request(testApp.server).get('/session').set(HEADER, token),
      401,
      'SESSION_EXPIRED',
    );
  });

  it('answers 401 SESSION_EXPIRED once expired by database time, and re-creates on POST /sessions', async () => {
    const { token, view } = await newSession();
    await db().prisma.$executeRaw`
      UPDATE session SET expires_at = now() - interval '1 minute' WHERE id = ${view.sessionId}::uuid`;

    expectError(
      await request(testApp.server).get('/patients').set(HEADER, token),
      401,
      'SESSION_EXPIRED',
    );
    const res = await createSession(token);
    expect(res.status).toBe(201);
    const fresh = SessionView.parse(res.body);
    expect(fresh.created).toBe(true);
    expect(fresh.sessionId).not.toBe(view.sessionId);
    // The expired remnant with the same hash was removed with its Patients (cascade).
    expect(await db().prisma.session.count({ where: { id: view.sessionId } })).toBe(0);
    expect(await rowCounts(view.sessionId)).toEqual({ patients: 0, treatments: 0 });
    expect(await rowCounts(fresh.sessionId)).toEqual({ patients: 3, treatments: 3 });
  });

  it('rejects an unknown field on POST /sessions with 400 and creates nothing', async () => {
    const token = generateSessionToken();
    const res = await request(testApp.server)
      .post('/sessions')
      .set(HEADER, token)
      .send({ seedKey: 'AUTH_LOGIN' });
    expect(expectError(res, 400, 'UNKNOWN_FIELD').error.field).toBe('seedKey');
    expect(await db().prisma.session.count({ where: { tokenHash: hashSessionToken(token) } })).toBe(
      0,
    );
  });

  it('GET /patients returns exactly the three PatientViews; GET /patients/:id the detail', async () => {
    const { token, view } = await newSession();
    const list = await request(testApp.server).get('/patients').set(HEADER, token);
    expect(list.status).toBe(200);
    const patients = PatientView.array().length(3).parse(list.body);
    expect(patients).toEqual(view.patients);

    const first = patients[0]!;
    const detail = await request(testApp.server).get(`/patients/${first.id}`).set(HEADER, token);
    expect(detail.status).toBe(200);
    const parsed = PatientDetail.parse(detail.body);
    expect(parsed.sourceContext.language).toBe('typescript');
    expect(parsed.id).toBe(first.id);
  });

  it('admits with an empty object (200) and records throttled activity', async () => {
    const { token, view } = await newSession();
    const patient = view.patients[1]!;
    const { prisma } = db();
    await prisma.$executeRaw`
      UPDATE session SET last_activity_at = now() - interval '10 minutes'
      WHERE id = ${view.sessionId}::uuid`;
    const before = await prisma.session.findUniqueOrThrow({ where: { id: view.sessionId } });

    const res = await request(testApp.server)
      .post(`/patients/${patient.id}/admit`)
      .set(HEADER, token)
      .send({});
    expect(res.status).toBe(200);
    expect(PatientView.parse(res.body)).toEqual(patient);

    const after = await prisma.session.findUniqueOrThrow({ where: { id: view.sessionId } });
    expect(after.lastActivityAt.getTime()).toBeGreaterThan(before.lastActivityAt.getTime());
    expect(after.expiresAt.getTime()).toBeGreaterThan(before.expiresAt.getTime());

    // Within the throttle interval a second Admission writes nothing.
    await request(testApp.server).post(`/patients/${patient.id}/admit`).set(HEADER, token).send({});
    const third = await prisma.session.findUniqueOrThrow({ where: { id: view.sessionId } });
    expect(third.lastActivityAt).toEqual(after.lastActivityAt);
    expect(await rowCounts(view.sessionId)).toEqual({ patients: 3, treatments: 3 });
  });

  it.each([
    [{ url: 'https://target.example/login' }, 'EXTERNAL_NOT_AVAILABLE', 'url'],
    [{ headers: { 'x-a': 'b' } }, 'UNKNOWN_FIELD', 'headers'],
    [{ payload: { username: 'x' } }, 'UNKNOWN_FIELD', 'payload'],
    [{ label: 'Mine' }, 'UNKNOWN_FIELD', 'label'],
    [{ method: 'DELETE' }, 'UNKNOWN_FIELD', 'method'],
  ])('admission with %p gives 400 %s and changes nothing', async (body, code, field) => {
    const { token, view } = await newSession();
    const patient = view.patients[0]!;
    const res = await request(testApp.server)
      .post(`/patients/${patient.id}/admit`)
      .set(HEADER, token)
      .send(body);
    expect(expectError(res, 400, code).error.field).toBe(field);
    expect(JSON.stringify(res.body)).not.toContain('target.example');

    const list = await request(testApp.server).get('/patients').set(HEADER, token);
    expect(PatientView.array().parse(list.body)).toEqual(view.patients);
  });

  it('answers 404 for a Patient of another Session, identical to a missing one', async () => {
    const a = await newSession();
    const b = await newSession();
    const foreign = b.view.patients[0]!.id;

    const responses = [
      await request(testApp.server).get(`/patients/${foreign}`).set(HEADER, a.token),
      await request(testApp.server)
        .post(`/patients/${foreign}/admit`)
        .set(HEADER, a.token)
        .send({}),
      await request(testApp.server).get(`/patients/${UNKNOWN_PATIENT}`).set(HEADER, a.token),
    ];
    const bodies = responses.map((res) => expectError(res, 404, 'NOT_FOUND').error);
    expect(bodies[0]).toEqual(bodies[2]);
    expect(bodies[1]).toEqual(bodies[2]);
  });

  it('answers 400 naming patientId for a malformed or overlong id', async () => {
    const { token } = await newSession();
    for (const id of ['abc', `${UNKNOWN_PATIENT}${'0'.repeat(40)}`]) {
      const res = await request(testApp.server).get(`/patients/${id}`).set(HEADER, token);
      expect(expectError(res, 400, 'VALIDATION_FAILED').error.field).toBe('patientId');
    }
  });

  it('keeps health public with no token', async () => {
    const res = await request(testApp.server).get('/health/ready');
    expect(res.status).toBe(200);
  });
});
