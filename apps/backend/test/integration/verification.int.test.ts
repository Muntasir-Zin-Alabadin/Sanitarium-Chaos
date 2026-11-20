// Verify Cure endpoint against PostgreSQL 16 (task 2.23; design 3.8, 4.1 row 16; Req 18.1 to
// 18.6, 18.9, 18.10, 18.12, 37.5). Every response is parsed with its strict contracts schema.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  ExaminationView,
  FindingDetailView,
  NotCoveredView,
  type SeedKey,
  SessionView,
  VerificationView,
} from '@sanitarium/contracts';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const SEED_KEYS: SeedKey[] = ['AUTH_LOGIN', 'LEDGER_TRANSFER', 'PROFILE_UPDATE'];

describeWithDatabase('Verify Cure endpoint (task 2.23)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  async function examined(seedKey: SeedKey): Promise<{
    token: string;
    sessionId: string;
    patientId: string;
    exam: ExaminationView;
  }> {
    const token = randomBytes(32).toString('base64url');
    const created = SessionView.parse(
      (await request(testApp.server).post('/sessions').set(HEADER, token).send({})).body,
    );
    const patientId = created.patients.find((p) => p.seedKey === seedKey)!.id;
    const res = await request(testApp.server)
      .post('/examinations')
      .set(HEADER, token)
      .send({ patientId, clientRequestId: randomUUID() });
    expect(res.status).toBe(200);
    return {
      token,
      sessionId: created.sessionId,
      patientId,
      exam: ExaminationView.parse(res.body),
    };
  }

  const verify = (token: string, id: string, body: object = {}) =>
    request(testApp.server).post(`/findings/${id}/verify-cure`).set(HEADER, token).send(body);
  const errorCode = (res: request.Response): string => ErrorEnvelope.parse(res.body).error.code;

  it.each(SEED_KEYS)(
    '%s: FAIL before treatment, PASS after, both attempts persisted and listed',
    async (seedKey) => {
      const { token, sessionId, patientId, exam } = await examined(seedKey);
      const primary = exam.findings.find((f) => f.isPrimary)!;
      const before = exam.results.find((r) => r.id === primary.resultId)!;
      const findingsBefore = await db().prisma.finding.findMany({
        where: { examinationId: exam.id },
        orderBy: { id: 'asc' },
      });

      const first = await verify(token, primary.id);
      expect(first.status).toBe(200);
      const failed = VerificationView.parse(first.body);
      expect(failed.result).toBe('FAIL');
      expect(failed.assertions.filter((a) => !a.passed).map((a) => a.id)).toEqual([
        'REPLAY_STATUS',
        'REPLAY_NO_CRASH',
        'REPLAY_BODY',
      ]);
      expect(failed.treatmentSnapshot).toEqual({ state: 'VULNERABLE', version: 0, resetEpoch: 0 });

      expect(
        (
          await request(testApp.server)
            .post(`/patients/${patientId}/treatment`)
            .set(HEADER, token)
            .send({})
        ).status,
      ).toBe(200);

      const second = await verify(token, primary.id);
      expect(second.status).toBe(200);
      const passed = VerificationView.parse(second.body);
      expect(passed.result).toBe('PASS');
      expect(passed.assertions).toHaveLength(6);
      expect(passed.assertions.every((a) => a.passed)).toBe(true);
      expect(passed.treatmentSnapshot).toEqual({ state: 'TREATED', version: 1, resetEpoch: 0 });
      expect(passed.executionModes).toEqual({
        before: 'DIRECT_SERVICE_INVOCATION',
        replay: 'DIRECT_SERVICE_INVOCATION',
        baseline: 'DIRECT_SERVICE_INVOCATION',
      });
      // Before evidence is the recorded finding result; after evidence is new.
      expect(passed.before).toEqual(before);
      expect(passed.after.replay).toMatchObject({
        kind: 'VERIFY_REPLAY',
        status: 400,
        flatline: false,
        examinationId: null,
        testCaseId: primary.testCaseId,
      });
      expect(passed.after.baseline).toMatchObject({ kind: 'VERIFY_BASELINE', testCaseId: null });
      expect(passed.beforeReset).toBe(false);
      // Not-covered list: the other non-VALID_REJECTION findings, unchanged (Req 18.10, 18.11).
      expect(passed.notCovered.map((f) => f.id)).toEqual(
        exam.findings
          .filter((f) => !f.isPrimary && f.failureClass !== 'VALID_REJECTION')
          .map((f) => f.id),
      );
      expect(
        await db().prisma.finding.findMany({
          where: { examinationId: exam.id },
          orderBy: { id: 'asc' },
        }),
      ).toEqual(findingsBefore);

      // Two attempts, each with exactly its two evidence rows.
      const attempts = await db().prisma.verificationAttempt.findMany({ where: { sessionId } });
      expect(attempts.map((a) => a.result).sort()).toEqual(['FAIL', 'PASS']);
      for (const attempt of attempts) {
        const rows = await db().prisma.executionResult.findMany({
          where: { verificationId: attempt.id },
          select: { id: true },
        });
        expect(rows.map((r) => r.id).sort()).toEqual(
          [attempt.replayResultId, attempt.baselineResultId].sort(),
        );
      }

      const detail = FindingDetailView.parse(
        (await request(testApp.server).get(`/findings/${primary.id}`).set(HEADER, token)).body,
      );
      expect(detail.verifications).toEqual([failed, passed]);
    },
  );

  it('returns NOT_COVERED for a non-primary finding with no replay and no attempt', async () => {
    const { token, sessionId, exam } = await examined('LEDGER_TRANSFER');
    const other = exam.findings.find((f) => !f.isPrimary && f.failureClass !== 'VALID_REJECTION')!;
    const resultsBefore = await db().prisma.executionResult.count({ where: { sessionId } });
    const res = await verify(token, other.id);
    expect(res.status).toBe(200);
    expect(NotCoveredView.parse(res.body).result).toBe('NOT_COVERED');
    expect(await db().prisma.verificationAttempt.count({ where: { sessionId } })).toBe(0);
    expect(await db().prisma.executionResult.count({ where: { sessionId } })).toBe(resultsBefore);
  });

  it("answers 404 for another Session's finding and 400 for invalid input, writing nothing", async () => {
    const a = await examined('AUTH_LOGIN');
    const b = await examined('PROFILE_UPDATE');
    const id = a.exam.findings.find((f) => f.isPrimary)!.id;
    const cases: [request.Test, number, string][] = [
      [verify(b.token, id), 404, 'NOT_FOUND'],
      [verify(a.token, randomUUID()), 404, 'NOT_FOUND'],
      [verify(a.token, id, { force: true }), 400, 'UNKNOWN_FIELD'],
      [verify(a.token, id, { url: 'https://example.test' }), 400, 'EXTERNAL_NOT_AVAILABLE'],
      [verify(a.token, 'not-a-uuid'), 400, 'VALIDATION_FAILED'],
      [
        request(testApp.server).post(`/findings/${id}/verify-cure`).send({}),
        401,
        'SESSION_REQUIRED',
      ],
    ];
    for (const [call, status, code] of cases) {
      const res = await call;
      expect([res.status, errorCode(res)]).toEqual([status, code]);
    }
    expect(
      await db().prisma.verificationAttempt.count({
        where: { sessionId: { in: [a.sessionId, b.sessionId] } },
      }),
    ).toBe(0);
  });
});
