// Property 20 against PostgreSQL 16 (tasks 1.15, 2.16, 2.17, 2.21, 2.23; design 4.1, 9;
// Req 20.1, 20.2). Each case creates two fresh Sessions A and B; A runs one Examination.
//
// Scope note: Patient, Examination, treatment, reset, autopsy, finding and verify-cure
// endpoints are covered.
import { randomBytes, randomUUID } from 'node:crypto';
import fc from 'fast-check';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

/** Every endpoint that takes a Session-owned identifier. */
const ID_ENDPOINTS = [
  'getPatient',
  'admitPatient',
  'startExamination',
  'listExaminations',
  'getExamination',
  'continueExamination',
  'applyTreatment',
  'resetPatient',
  'requestAutopsy',
  'getFinding',
  'verifyCure',
] as const;
type IdEndpoint = (typeof ID_ENDPOINTS)[number];

/** Endpoints whose identifier is an Examination id. */
const EXAMINATION_ID_ENDPOINTS: ReadonlySet<IdEndpoint> = new Set([
  'getExamination',
  'continueExamination',
]);

/** Endpoints whose identifier is a Finding id; the remaining ones take a Patient id. */
const FINDING_ID_ENDPOINTS: ReadonlySet<IdEndpoint> = new Set([
  'requestAutopsy',
  'getFinding',
  'verifyCure',
]);

/** Endpoints with no identifier, called with B's token: they must return none of A's data. */
const LIST_ENDPOINTS = ['getSession', 'listPatients', 'resumeSession'] as const;
type ListEndpoint = (typeof LIST_ENDPOINTS)[number];

const caseArb = fc.record({
  bFirst: fc.boolean(),
  aPatient: fc.nat({ max: 2 }),
  aAdmitsFirst: fc.boolean(),
  // A treats its Patient after the Examination, so B's reset attempt would have an effect.
  aTreats: fc.boolean(),
  // A requests the Autopsy of its primary finding first, so B's reads would expose it.
  aAutopsies: fc.boolean(),
  // A runs Verify Cure on its primary finding first, so B's reads would expose the attempt.
  aVerifies: fc.boolean(),
  idCalls: fc.array(fc.constantFrom(...ID_ENDPOINTS), { minLength: 1, maxLength: 4 }),
  listCalls: fc.array(fc.constantFrom(...LIST_ENDPOINTS), { maxLength: 3 }),
  // A well-formed id owned by nobody, for the "identical to missing" comparison.
  missingId: fc.uuid({ version: 4 }),
});

interface Created {
  readonly token: string;
  readonly sessionId: string;
  readonly patientIds: string[];
}

describeWithDatabase('Property 20 (Session isolation)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  async function createSession(): Promise<Created> {
    const token = randomBytes(32).toString('base64url');
    const res = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    expect(res.status).toBe(201);
    const body = res.body as { sessionId: string; patients: { id: string }[] };
    return { token, sessionId: body.sessionId, patientIds: body.patients.map((p) => p.id) };
  }

  function callWithId(endpoint: IdEndpoint, token: string, id: string): request.Test {
    const server = testApp.server;
    switch (endpoint) {
      case 'getPatient':
        return request(server).get(`/patients/${id}`).set(HEADER, token);
      case 'admitPatient':
        return request(server).post(`/patients/${id}/admit`).set(HEADER, token).send({});
      case 'startExamination':
        return request(server)
          .post('/examinations')
          .set(HEADER, token)
          .send({ patientId: id, clientRequestId: randomUUID() });
      case 'listExaminations':
        return request(server).get(`/patients/${id}/examinations`).set(HEADER, token);
      case 'getExamination':
        return request(server).get(`/examinations/${id}`).set(HEADER, token);
      case 'continueExamination':
        return request(server).post(`/examinations/${id}/continue`).set(HEADER, token).send({});
      case 'applyTreatment':
        return request(server).post(`/patients/${id}/treatment`).set(HEADER, token).send({});
      case 'resetPatient':
        return request(server).post(`/patients/${id}/reset`).set(HEADER, token).send({});
      case 'requestAutopsy':
        return request(server).post(`/findings/${id}/autopsy`).set(HEADER, token).send({});
      case 'getFinding':
        return request(server).get(`/findings/${id}`).set(HEADER, token);
      case 'verifyCure':
        return request(server).post(`/findings/${id}/verify-cure`).set(HEADER, token).send({});
    }
  }

  function callList(endpoint: ListEndpoint, token: string): request.Test {
    switch (endpoint) {
      case 'getSession':
        return request(testApp.server).get('/session').set(HEADER, token);
      case 'listPatients':
        return request(testApp.server).get('/patients').set(HEADER, token);
      case 'resumeSession':
        return request(testApp.server).post('/sessions').set(HEADER, token).send({});
    }
  }

  /** The error body without its per-request id. */
  const errorOf = (res: request.Response): unknown => (res.body as { error: unknown }).error;

  // Feature: sanitarium-chaos, Property 20: Sessions are isolated
  // **Validates: Requirements 20.1, 20.2**
  it("answers 404 for every identifier of Session A called with B's token and returns no data of A", async () => {
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        let a: Created;
        let b: Created;
        if (c.bFirst) {
          b = await createSession();
          a = await createSession();
        } else {
          a = await createSession();
          b = await createSession();
        }
        const target = a.patientIds[c.aPatient]!;
        if (c.aAdmitsFirst) {
          const own = await callWithId('admitPatient', a.token, target);
          expect(own.status).toBe(200);
        }
        const exam = await callWithId('startExamination', a.token, target);
        expect(exam.status).toBe(200);
        const examBody = exam.body as {
          id: string;
          findings: { id: string; isPrimary: boolean }[];
        };
        const examinationId = examBody.id;
        // Every seed's fallback set has exactly one primary finding (an Autopsy target).
        const findingId = examBody.findings.find((f) => f.isPrimary)!.id;
        if (c.aAutopsies) {
          expect((await callWithId('requestAutopsy', a.token, findingId)).status).toBe(200);
        }
        const aAutopsyCount = c.aAutopsies ? 1 : 0;
        if (c.aTreats) {
          expect((await callWithId('applyTreatment', a.token, target)).status).toBe(200);
        }
        if (c.aVerifies) {
          expect((await callWithId('verifyCure', a.token, findingId)).status).toBe(200);
        }
        const aVerificationCount = c.aVerifies ? 1 : 0;
        const aTreatments = await db().prisma.treatmentState.findMany({
          where: { sessionId: a.sessionId },
          orderBy: { patientId: 'asc' },
        });
        const idFor = (endpoint: IdEndpoint): string =>
          EXAMINATION_ID_ENDPOINTS.has(endpoint)
            ? examinationId
            : FINDING_ID_ENDPOINTS.has(endpoint)
              ? findingId
              : target;
        const aIds = [a.sessionId, ...a.patientIds, examinationId, findingId];
        const expectNoDataOfA = (res: request.Response): void => {
          for (const id of aIds) {
            expect(res.text).not.toContain(id);
            expect(JSON.stringify(res.headers)).not.toContain(id);
          }
        };

        for (const endpoint of c.idCalls) {
          const res = await callWithId(endpoint, b.token, idFor(endpoint));
          expect(res.status).toBe(404);
          expect(errorOf(res)).toMatchObject({ code: 'NOT_FOUND' });
          // Identical to an identifier that exists nowhere.
          const missing = await callWithId(endpoint, b.token, c.missingId);
          expect(missing.status).toBe(404);
          expect(errorOf(res)).toEqual(errorOf(missing));
          expectNoDataOfA(res);
        }
        for (const endpoint of c.listCalls) {
          const res = await callList(endpoint, b.token);
          expect(res.status).toBe(200);
          expectNoDataOfA(res);
          // B's own data is still served.
          expect(res.text).toContain(b.patientIds[0]!);
        }

        // A still sees its own Patient: the 404 came from scoping, not from a missing row.
        const own = await callWithId('getPatient', a.token, target);
        expect(own.status).toBe(200);
        const ownExam = await callWithId('getExamination', a.token, examinationId);
        expect(ownExam.status).toBe(200);
        // B's rejected calls created no Examination in either Session.
        expect(await db().prisma.examination.count({ where: { sessionId: b.sessionId } })).toBe(0);
        expect(await db().prisma.examination.count({ where: { sessionId: a.sessionId } })).toBe(1);
        // B's treatment and reset calls changed no Treatment_State of A and wrote no ResetEvent.
        expect(
          await db().prisma.treatmentState.findMany({
            where: { sessionId: a.sessionId },
            orderBy: { patientId: 'asc' },
          }),
        ).toEqual(aTreatments);
        expect(await db().prisma.resetEvent.count({ where: { sessionId: a.sessionId } })).toBe(0);
        // B's autopsy calls stored no report in either Session.
        expect(await db().prisma.autopsyReport.count({ where: { sessionId: a.sessionId } })).toBe(
          aAutopsyCount,
        );
        expect(await db().prisma.autopsyReport.count({ where: { sessionId: b.sessionId } })).toBe(
          0,
        );
        // B's verify-cure calls ran no replay and stored no attempt in either Session.
        expect(
          await db().prisma.verificationAttempt.count({ where: { sessionId: a.sessionId } }),
        ).toBe(aVerificationCount);
        expect(
          await db().prisma.verificationAttempt.count({ where: { sessionId: b.sessionId } }),
        ).toBe(0);
        expect(
          await db().prisma.executionResult.count({
            where: { sessionId: a.sessionId, verificationId: { not: null } },
          }),
        ).toBe(2 * aVerificationCount);
        const ownFinding = await callWithId('getFinding', a.token, findingId);
        expect(ownFinding.status).toBe(200);
      }),
    );
  }, 600_000);
});
