// Property 18 against PostgreSQL 16 (task 1.13; design 3.4; Req 2.3 to 2.5, 2.10, 5.1, 5.10,
// 5.11, 6.1, 6.2, 6.15). Each case uses a fresh token, so cases never share a Session.
// Requests of one step run concurrently on a listening server, so the create-Session
// transactions really race for the global advisory lock.
//
// The interleavings cover create-Session, resume-Session, Admission, Apply Treatment (task
// 2.17), Reset (task 2.17) and the reads.
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import fc from 'fast-check';
import { ApplyTreatmentResponse, ResetPatientResponse } from '@sanitarium/contracts';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
/** The three Demo_Lab seed keys (Req 5.1), restated for the oracle. */
const SEED_KEYS = ['AUTH_LOGIN', 'LEDGER_TRANSFER', 'PROFILE_UPDATE'];

type Op =
  | { readonly kind: 'create' }
  | { readonly kind: 'getSession' }
  | { readonly kind: 'listPatients' }
  | { readonly kind: 'admit' | 'apply' | 'reset'; readonly patient: number };

const patientOp = (kind: 'admit' | 'apply' | 'reset'): fc.Arbitrary<Op> =>
  fc.nat({ max: 2 }).map((patient): Op => ({ kind, patient }));

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 3, arbitrary: fc.constant<Op>({ kind: 'create' }) },
  fc.constant<Op>({ kind: 'getSession' }),
  fc.constant<Op>({ kind: 'listPatients' }),
  { weight: 2, arbitrary: patientOp('admit') },
  { weight: 2, arbitrary: patientOp('apply') },
  { weight: 2, arbitrary: patientOp('reset') },
);

/** Operations that need a Patient id (none exists before the first step). */
const NEEDS_PATIENT: ReadonlySet<Op['kind']> = new Set(['admit', 'apply', 'reset']);

const caseArb = fc.record({
  // An expired Session with the same token hash exists before the first step (Req 2.5 path).
  expiredRemnant: fc.boolean(),
  // First step: concurrent create-Session calls racing each other (plus reads that may 401).
  first: fc.tuple(
    fc.constant<Op>({ kind: 'create' }),
    fc.array(fc.oneof(fc.constant<Op>({ kind: 'create' }), opArb), { maxLength: 4 }),
  ),
  // Later steps: concurrent mixes of resume, Admission and reads.
  later: fc.array(fc.array(opArb, { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 3 }),
});

interface Snapshot {
  readonly patients: string[];
  readonly treatments: string[];
}

describeWithDatabase('Property 18 (exactly three seeded Patients)', () => {
  const db = useTestDatabase();
  let testApp: TestApp;
  let baseUrl: string;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
    // Listen once: concurrent Supertest calls on an unbound server would each try to bind it.
    await new Promise<void>((resolve) => testApp.server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(testApp.server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await testApp?.close();
  });

  function run(op: Op, token: string, patientIds: readonly string[]): request.Test {
    switch (op.kind) {
      case 'create':
        return request(baseUrl).post('/sessions').set(HEADER, token).send({});
      case 'getSession':
        return request(baseUrl).get('/session').set(HEADER, token);
      case 'listPatients':
        return request(baseUrl).get('/patients').set(HEADER, token);
      case 'admit':
        return request(baseUrl)
          .post(`/patients/${patientIds[op.patient]!}/admit`)
          .set(HEADER, token)
          .send({});
      case 'apply':
        return request(baseUrl)
          .post(`/patients/${patientIds[op.patient]!}/treatment`)
          .set(HEADER, token)
          .send({});
      case 'reset':
        return request(baseUrl)
          .post(`/patients/${patientIds[op.patient]!}/reset`)
          .set(HEADER, token)
          .send({});
    }
  }

  /** Every column of the Session's Patients and Treatment_States, straight from the table. */
  async function snapshot(sessionId: string): Promise<Snapshot> {
    const { prisma } = db();
    const patients = await prisma.$queryRaw<{ row: string }[]>`
      SELECT row_to_json(p)::text AS row FROM patient p
      WHERE session_id = ${sessionId}::uuid ORDER BY id`;
    const treatments = await prisma.$queryRaw<{ row: string }[]>`
      SELECT row_to_json(t)::text AS row FROM treatment_state t
      WHERE session_id = ${sessionId}::uuid ORDER BY patient_id`;
    return { patients: patients.map((r) => r.row), treatments: treatments.map((r) => r.row) };
  }

  // Feature: sanitarium-chaos, Property 18: Every Session holds exactly three distinct seeded Patients
  // **Validates: Requirements 2.3, 2.4, 2.5, 2.10, 5.1, 5.10, 5.11, 6.1, 6.2, 6.15**
  it('keeps exactly three distinct seeded Patients with one Treatment_State each under concurrent create, resume, Admission, treatment and reset', async () => {
    const { prisma } = db();
    await fc.assert(
      fc.asyncProperty(caseArb, async ({ expiredRemnant, first, later }) => {
        const token = randomBytes(32).toString('base64url');
        let remnantId: string | undefined;
        if (expiredRemnant) {
          const res = await request(baseUrl).post('/sessions').set(HEADER, token).send({});
          expect(res.status).toBe(201);
          remnantId = (res.body as { sessionId: string }).sessionId;
          await prisma.$executeRaw`
            UPDATE session SET expires_at = now() - interval '1 minute'
            WHERE id = ${remnantId}::uuid`;
        }

        // Step 1: no active Session yet; Patient operations have no id to target, so skip them.
        const firstOps = [first[0], ...first[1]].filter((op) => !NEEDS_PATIENT.has(op.kind));
        const firstResponses = await Promise.all(firstOps.map((op) => run(op, token, [])));
        const creates = firstResponses.filter((_, i) => firstOps[i]!.kind === 'create');
        // Exactly one concurrent create makes the Session (201); the others resume it (200).
        expect(creates.map((r) => r.status).sort()).toEqual(
          [201, ...Array<number>(creates.length - 1).fill(200)].sort(),
        );
        const sessionIds = new Set(creates.map((r) => (r.body as { sessionId: string }).sessionId));
        expect(sessionIds.size).toBe(1);
        const sessionId = [...sessionIds][0]!;
        expect(sessionId).not.toBe(remnantId);
        for (const [i, res] of firstResponses.entries()) {
          if (firstOps[i]!.kind !== 'create') expect([200, 401]).toContain(res.status);
        }

        const seeded = await snapshot(sessionId);
        const patientIds = seeded.patients.map((row) => (JSON.parse(row) as { id: string }).id);

        // Later steps: no operation changes a Patient field; resume and Admission also change
        // no Treatment_State field, so Treatment_States are compared only without treatment ops.
        let treated = false;
        for (const step of later) {
          const responses = await Promise.all(step.map((op) => run(op, token, patientIds)));
          for (const [i, res] of responses.entries()) {
            expect(res.status).toBe(200);
            const kind = step[i]!.kind;
            if (kind === 'create') {
              expect(res.body).toMatchObject({ sessionId, created: false });
            } else if (kind === 'apply') {
              ApplyTreatmentResponse.parse(res.body);
              treated = true;
            } else if (kind === 'reset') {
              ResetPatientResponse.parse(res.body);
              treated = true;
            }
          }
        }
        const finalSnapshot = await snapshot(sessionId);
        expect(finalSnapshot.patients).toEqual(seeded.patients);
        if (!treated) expect(finalSnapshot.treatments).toEqual(seeded.treatments);

        // Exactly one Session row for the hash; the expired remnant (if any) is gone.
        const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
        const sessions = await prisma.session.findMany({
          where: { tokenHash },
          select: { id: true },
        });
        expect(sessions.map((s) => s.id)).toEqual([sessionId]);

        // Exactly three Patients with distinct seed keys, each with exactly one Treatment_State.
        const patients = await prisma.patient.findMany({
          where: { sessionId },
          select: { id: true, seedKey: true },
        });
        expect(patients.map((p) => p.seedKey).sort()).toEqual(SEED_KEYS);
        const treatments = await prisma.treatmentState.findMany({
          where: { sessionId },
          select: { patientId: true },
        });
        expect(treatments.map((t) => t.patientId).sort()).toEqual(patients.map((p) => p.id).sort());
      }),
      // Each case runs up to ~20 real HTTP requests whose create transactions serialize on
      // the global advisory lock in PostgreSQL; 50 runs keep the test near 15 s.
      { numRuns: 50 },
    );
  }, 180_000);
});
