// Property 7 against PostgreSQL 16 (task 2.25; design 3.8; Req 18.10, 18.12).
//
// Setup: one Session with a completed Examination for each of the three Patients (the full
// pipeline, deterministic fallback). Each case picks one non-primary finding: either a
// finding the Examination recorded, or a new non-primary finding inserted into that
// Examination whose payload is one of its stored payloads (the primary trigger payload
// included) with any Failure_Class. Treatment_State is set first (apply, reset or as is).
// The executor is spied with call-through, so behavior is unchanged and calls are counted.
// Oracle: the response is exactly the NOT_COVERED view, the executor saw zero calls, and no
// VerificationAttempt, ExecutionResult or Finding change was written.
import { randomBytes, randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { FailureClass, type SeedKey, SessionView } from '@sanitarium/contracts';
import request from 'supertest';
import { DemoLabExecutor } from '../../src/demo-lab/demo-lab.executor';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TreatmentService } from '../../src/treatment/treatment.service';
import {
  NOT_COVERED_EXPLANATION,
  VerificationService,
} from '../../src/verification/verification.service';
import { insertFinding } from '../helpers/finding-fixture';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const SEED_KEYS: SeedKey[] = ['AUTH_LOGIN', 'LEDGER_TRANSFER', 'PROFILE_UPDATE'];

interface ExamFixture {
  readonly patientId: string;
  readonly examinationId: string;
  readonly payloads: readonly unknown[];
  readonly nonPrimaryFindingIds: readonly string[];
}

describeWithDatabase('Property 7 (Verify Cure is scoped to the Primary_Vulnerability)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;
  let sessionId: string;
  const exams: ExamFixture[] = [];

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
    const token = randomBytes(32).toString('base64url');
    const created = SessionView.parse(
      (await request(testApp.server).post('/sessions').set(HEADER, token).send({})).body,
    );
    sessionId = created.sessionId;
    for (const seedKey of SEED_KEYS) {
      const patientId = created.patients.find((p) => p.seedKey === seedKey)!.id;
      const res = await request(testApp.server)
        .post('/examinations')
        .set(HEADER, token)
        .send({ patientId, clientRequestId: randomUUID() });
      expect(res.status).toBe(200);
      const examinationId = (res.body as { id: string }).id;
      const testCases = await db().prisma.testCase.findMany({
        where: { examinationId },
        select: { payload: true },
      });
      const findings = await db().prisma.finding.findMany({
        where: { examinationId, isPrimary: false },
        select: { id: true },
      });
      exams.push({
        patientId,
        examinationId,
        payloads: testCases.map((t) => t.payload),
        nonPrimaryFindingIds: findings.map((f) => f.id),
      });
    }
    // The pipeline must have produced recorded non-primary findings to pick from.
    expect(exams.every((e) => e.nonPrimaryFindingIds.length > 0)).toBe(true);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const caseArb = fc.record({
    examIndex: fc.nat({ max: SEED_KEYS.length - 1 }),
    treatment: fc.constantFrom('apply', 'reset', 'none'),
    finding: fc.oneof(
      fc.record({ kind: fc.constant('recorded' as const), pick: fc.nat() }),
      fc.record({
        kind: fc.constant('inserted' as const),
        pick: fc.nat(),
        failureClass: fc.constantFrom(...FailureClass.options),
      }),
    ),
  });

  // Feature: sanitarium-chaos, Property 7: Verify Cure is scoped to the Primary_Vulnerability
  // **Validates: Requirements 18.10, 18.12**
  it('returns NOT_COVERED with zero executor calls and no persisted attempt', async () => {
    const { prisma } = db();
    const service = testApp.moduleRef.get(VerificationService);
    const treatments = testApp.moduleRef.get(TreatmentService);
    const executor = testApp.moduleRef.get(DemoLabExecutor);
    const spy = jest.spyOn(executor, 'execute');
    let ordinal = 1000;
    try {
      await fc.assert(
        fc.asyncProperty(caseArb, async (c) => {
          const exam = exams[c.examIndex]!;
          if (c.treatment === 'apply') await treatments.apply(sessionId, exam.patientId);
          if (c.treatment === 'reset') await treatments.reset(sessionId, exam.patientId);

          let findingId: string;
          if (c.finding.kind === 'recorded') {
            findingId =
              exam.nonPrimaryFindingIds[c.finding.pick % exam.nonPrimaryFindingIds.length]!;
          } else {
            ordinal += 1;
            ({ findingId } = await insertFinding(prisma, {
              sessionId,
              patientId: exam.patientId,
              examinationId: exam.examinationId,
              ordinal,
              payload: exam.payloads[c.finding.pick % exam.payloads.length],
              isPrimary: false,
              failureClass: c.finding.failureClass,
            }));
          }

          const findingsBefore = await prisma.finding.findMany({
            where: { sessionId },
            orderBy: { id: 'asc' },
          });
          const resultsBefore = await prisma.executionResult.count({ where: { sessionId } });
          spy.mockClear();

          const response = await service.verify(sessionId, findingId);

          expect(response).toEqual({ result: 'NOT_COVERED', explanation: NOT_COVERED_EXPLANATION });
          expect(response.result).not.toBe('PASS');
          expect(spy).toHaveBeenCalledTimes(0);
          expect(await prisma.verificationAttempt.count({ where: { sessionId } })).toBe(0);
          expect(await prisma.executionResult.count({ where: { sessionId } })).toBe(resultsBefore);
          expect(
            await prisma.finding.findMany({ where: { sessionId }, orderBy: { id: 'asc' } }),
          ).toEqual(findingsBefore);
        }),
        { numRuns: 100 },
      );
    } finally {
      spy.mockRestore();
    }
  }, 600_000);
});
