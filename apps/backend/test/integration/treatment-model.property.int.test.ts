// Property 10 against PostgreSQL 16 (task 2.18; design 3.8; Req 5.4, 17.7, 17.8, 19.3).
// Model-based: every apply or reset response, and every Patient's stored
// (state, version, resetEpoch) after each step, must equal an in-memory reference model.
// Each case uses a fresh Session.
import { randomBytes } from 'node:crypto';
import fc from 'fast-check';
import { ApplyTreatmentResponse, ResetPatientResponse, SessionView } from '@sanitarium/contracts';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

type Op = { readonly kind: 'apply' | 'reset'; readonly patient: number };

const opArb: fc.Arbitrary<Op> = fc.record({
  kind: fc.constantFrom<'apply' | 'reset'>('apply', 'reset'),
  patient: fc.nat({ max: 2 }),
});

/** Reference model of one Patient's Treatment_State (design 3.8, written from the spec). */
interface ModelState {
  state: 'VULNERABLE' | 'TREATED';
  version: number;
  resetEpoch: number;
  resetEvents: number;
}

/** Applies one operation to the model; returns the "already" flag the response must carry. */
function step(model: ModelState, kind: Op['kind']): boolean {
  if (kind === 'apply') {
    if (model.state === 'TREATED') return true;
    model.state = 'TREATED';
    model.version += 1;
    return false;
  }
  if (model.state === 'VULNERABLE') return true;
  model.state = 'VULNERABLE';
  model.version += 1;
  model.resetEpoch += 1;
  model.resetEvents += 1;
  return false;
}

describeWithDatabase('Property 10 (treatment model)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // Feature: sanitarium-chaos, Property 10: Treatment operations are idempotent and isolated
  // **Validates: Requirements 5.4, 17.7, 17.8, 19.3**
  it('matches the reference model for any sequence of apply and reset across the three Patients', async () => {
    const { prisma } = db();
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 12 }), async (ops) => {
        const token = randomBytes(32).toString('base64url');
        const created = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
        expect(created.status).toBe(201);
        const session = SessionView.parse(created.body);
        const ids = session.patients.map((p) => p.id);
        const model: ModelState[] = ids.map(() => ({
          state: 'VULNERABLE',
          version: 0,
          resetEpoch: 0,
          resetEvents: 0,
        }));

        for (const op of ops) {
          const id = ids[op.patient]!;
          const res = await request(testApp.server)
            .post(`/patients/${id}/${op.kind === 'apply' ? 'treatment' : 'reset'}`)
            .set(HEADER, token)
            .send({});
          expect(res.status).toBe(200);
          const already = step(model[op.patient]!, op.kind);
          const m = model[op.patient]!;
          const expected = { state: m.state, version: m.version, resetEpoch: m.resetEpoch };
          if (op.kind === 'apply') {
            const body = ApplyTreatmentResponse.parse(res.body);
            expect(body.alreadyApplied).toBe(already);
            expect(body.treatment).toMatchObject(expected);
          } else {
            const body = ResetPatientResponse.parse(res.body);
            expect(body.alreadyInitial).toBe(already);
            expect(body.treatment).toMatchObject(expected);
            expect(body.resetEvent === undefined).toBe(already);
          }

          // Every Patient of the Session, straight from the tables, equals the model.
          const rows = await prisma.treatmentState.findMany({
            where: { sessionId: session.sessionId },
            select: { patientId: true, state: true, version: true, resetEpoch: true },
          });
          const events = await prisma.resetEvent.groupBy({
            by: ['patientId'],
            where: { sessionId: session.sessionId },
            _count: { _all: true },
          });
          for (const [i, pid] of ids.entries()) {
            const row = rows.find((r) => r.patientId === pid);
            const want = model[i]!;
            expect(row).toEqual({
              patientId: pid,
              state: want.state,
              version: want.version,
              resetEpoch: want.resetEpoch,
            });
            const count = events.find((e) => e.patientId === pid)?._count._all ?? 0;
            expect(count).toBe(want.resetEvents);
          }
        }
      }),
      { numRuns: 100 },
    );
  }, 600_000);
});
