// Property 12 against PostgreSQL 16 (task 2.20; design 3.8; Req 19.1, 19.2, 19.4).
// Each case builds a random history for one Patient (Examinations through the API, apply and
// reset through the API, AutopsyReport and VerificationAttempt rows inserted directly because
// their services land in tasks 2.21 and 2.23), brings the Patient to TREATED, resets it, and
// checks the reset against the stored rows and a fresh execution of the triggering payload.
import { randomBytes, randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { ResetPatientResponse, SessionView, type SeedKey } from '@sanitarium/contracts';
import request from 'supertest';
import { DemoLabExecutor } from '../../src/demo-lab/demo-lab.executor';
import { SeedRegistry } from '../../src/demo-lab/seed-registry';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

type HistoryOp =
  | { readonly kind: 'examination' }
  | { readonly kind: 'apply' }
  | { readonly kind: 'reset' }
  | { readonly kind: 'autopsy'; readonly pick: number }
  | { readonly kind: 'verification'; readonly pick: number };

const historyOpArb: fc.Arbitrary<HistoryOp> = fc.oneof(
  fc.constant<HistoryOp>({ kind: 'examination' }),
  { weight: 2, arbitrary: fc.constant<HistoryOp>({ kind: 'apply' }) },
  { weight: 2, arbitrary: fc.constant<HistoryOp>({ kind: 'reset' }) },
  fc.nat({ max: 20 }).map((pick): HistoryOp => ({ kind: 'autopsy', pick })),
  fc.nat({ max: 20 }).map((pick): HistoryOp => ({ kind: 'verification', pick })),
);

const caseArb = fc.record({
  patient: fc.nat({ max: 2 }),
  // At most two Examinations per case keep the run time bounded.
  history: fc
    .array(historyOpArb, { maxLength: 6 })
    .filter((ops) => ops.filter((op) => op.kind === 'examination').length <= 2),
});

/** History tables of design 5.2 that a reset must not touch, read as raw rows. */
const HISTORY_TABLES = [
  'examination',
  'test_case',
  'execution_result',
  'finding',
  'autopsy_report',
  'verification_attempt',
] as const;

describeWithDatabase('Property 12 (reset preserves history)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const post = (path: string, token: string, body: object = {}) =>
    request(testApp.server).post(path).set(HEADER, token).send(body);

  /** Every history row of the Session as JSON text, per table, in id order. */
  async function historySnapshot(sessionId: string): Promise<Record<string, string[]>> {
    const { prisma } = db();
    const out: Record<string, string[]> = {};
    for (const table of HISTORY_TABLES) {
      const rows = await prisma.$queryRawUnsafe<{ row: string }[]>(
        `SELECT row_to_json(t)::text AS row FROM ${table} t WHERE session_id = $1::uuid ORDER BY id`,
        sessionId,
      );
      out[table] = rows.map((r) => r.row);
    }
    return out;
  }

  // Feature: sanitarium-chaos, Property 12: Reset restores the initial state and preserves history
  // **Validates: Requirements 19.1, 19.2, 19.4**
  it('resets to VULNERABLE with the next epoch, one ResetEvent, untouched history and the Flatline again', async () => {
    const { prisma } = db();
    const executor = testApp.moduleRef.get(DemoLabExecutor);
    const seeds = testApp.moduleRef.get(SeedRegistry);
    await fc.assert(
      fc.asyncProperty(caseArb, async (c) => {
        const token = randomBytes(32).toString('base64url');
        const created = await post('/sessions', token);
        expect(created.status).toBe(201);
        const session = SessionView.parse(created.body);
        const patient = session.patients[c.patient]!;
        const sessionId = session.sessionId;

        for (const op of c.history) {
          if (op.kind === 'examination') {
            const res = await post('/examinations', token, {
              patientId: patient.id,
              clientRequestId: randomUUID(),
            });
            expect(res.status).toBe(200);
          } else if (op.kind === 'apply' || op.kind === 'reset') {
            const path = op.kind === 'apply' ? 'treatment' : 'reset';
            expect((await post(`/patients/${patient.id}/${path}`, token)).status).toBe(200);
          } else {
            const findings = await prisma.finding.findMany({
              where: { patientId: patient.id },
              orderBy: { id: 'asc' },
              select: { id: true, resultId: true, autopsyReport: { select: { id: true } } },
            });
            if (findings.length === 0) continue;
            const finding = findings[op.pick % findings.length]!;
            const t = await prisma.treatmentState.findUniqueOrThrow({
              where: { patientId: patient.id },
            });
            if (op.kind === 'autopsy') {
              if (finding.autopsyReport !== null) continue;
              await prisma.autopsyReport.create({
                data: {
                  sessionId,
                  findingId: finding.id,
                  source: 'DETERMINISTIC_FALLBACK',
                  report: { fixture: 'history row for Property 12' },
                },
              });
            } else {
              await prisma.verificationAttempt.create({
                data: {
                  sessionId,
                  patientId: patient.id,
                  findingId: finding.id,
                  result: t.state === 'TREATED' ? 'PASS' : 'FAIL',
                  assertions: [],
                  beforeResultId: finding.resultId,
                  replayResultId: randomUUID(),
                  baselineResultId: randomUUID(),
                  executionModes: {},
                  treatmentState: t.state,
                  treatmentVersion: t.version,
                  resetEpoch: t.resetEpoch,
                },
              });
            }
          }
        }

        // Bring the Patient to TREATED so the reset changes state.
        const current = await prisma.treatmentState.findUniqueOrThrow({
          where: { patientId: patient.id },
        });
        if (current.state === 'VULNERABLE') {
          expect((await post(`/patients/${patient.id}/treatment`, token)).status).toBe(200);
        }
        const before = await prisma.treatmentState.findUniqueOrThrow({
          where: { patientId: patient.id },
        });
        const history = await historySnapshot(sessionId);
        const eventsBefore = await prisma.resetEvent.count({ where: { patientId: patient.id } });

        const res = await post(`/patients/${patient.id}/reset`, token);
        expect(res.status).toBe(200);
        const body = ResetPatientResponse.parse(res.body);
        expect(body.alreadyInitial).toBe(false);

        const after = await prisma.treatmentState.findUniqueOrThrow({
          where: { patientId: patient.id },
        });
        expect([after.state, after.version, after.resetEpoch]).toEqual([
          'VULNERABLE',
          before.version + 1,
          before.resetEpoch + 1,
        ]);
        expect(body.treatment).toMatchObject({
          state: after.state,
          version: after.version,
          resetEpoch: after.resetEpoch,
        });
        expect(await historySnapshot(sessionId)).toEqual(history);
        // Fewer than 50 events exist here, so no pruning hides the new one.
        expect(await prisma.resetEvent.count({ where: { patientId: patient.id } })).toBe(
          eventsBefore + 1,
        );

        // Req 19.4: the original triggering payload gives the Flatline result again.
        const seed = seeds.get(patient.seedKey as SeedKey);
        const result = await executor.execute(
          {
            sessionId,
            patient: { id: patient.id, seedKey: patient.seedKey },
            kind: 'ADVERSARIAL',
            payload: seed.primaryVulnerability.triggerPayload,
          },
          { signal: new AbortController().signal },
        );
        expect([result.status, result.flatline]).toEqual([
          seed.primaryVulnerability.untreated.status,
          true,
        ]);
        expect(result.meta.matchedVulnerabilityId).toBe(seed.primaryVulnerability.id);
        expect(result.meta.resetEpoch).toBe(after.resetEpoch);
      }),
      { numRuns: 100 },
    );
  }, 900_000);
});
