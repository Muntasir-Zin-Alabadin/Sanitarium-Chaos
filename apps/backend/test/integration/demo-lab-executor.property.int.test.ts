// Property 14 (design section 6) against PostgreSQL 16: the executor is total over any JSON
// payload, any seed and any Treatment_State, and never faults the process. The oracle is the
// shared `ExecutionResult` contract plus byte limits measured here with Buffer.
import { ExecutionResult, generateSessionToken, SessionView } from '@sanitarium/contracts';
import fc from 'fast-check';
import request from 'supertest';
import { DemoLabExecutor } from '../../src/demo-lab/demo-lab.executor';
import { SEEDS } from '../../src/demo-lab/seed-registry';
import type { ReadonlyJsonValue } from '../../src/execution/executor.port';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const protoKeysBefore = Object.getOwnPropertyNames(Object.prototype).sort();

/** Objects carrying an own `__proto__` key, as JSON.parse produces them. */
const protoObjectArb = fc
  .tuple(
    fc.jsonValue({ maxDepth: 2 }),
    fc.dictionary(fc.string({ maxLength: 8 }), fc.jsonValue({ maxDepth: 1 })),
  )
  .map(([inner, rest]) => {
    const text = `{"__proto__":${JSON.stringify(inner)},"nested":{"__proto__":{"polluted":true}},"rest":${JSON.stringify(rest)}}`;
    return JSON.parse(text) as ReadonlyJsonValue;
  });

/** Seed-shaped payloads (baseline and fallback payloads with one field replaced). */
const seedShapedArb = fc
  .tuple(
    fc.constantFrom(
      ...SEEDS.flatMap((s) => [s.baselinePayload, ...Object.values(s.fallbackPayloads)]),
    ),
    fc.constantFrom('password', 'amount', 'role', 'memo', 'displayName', '__proto__', 'isAdmin'),
    fc.oneof(
      fc.jsonValue({ maxDepth: 2 }),
      fc.constant(null),
      fc.integer({ min: -10_000, max: 10_000 }),
      fc.constantFrom('admin', 'superadmin', "x'; --"),
      fc.integer({ min: 0, max: 20_000 }).map((n) => 'Z'.repeat(n)),
    ),
  )
  .map(([start, key, value]) => {
    const entries = new Map<string, unknown>(Object.entries(start));
    entries.set(key, value);
    return Object.fromEntries(entries) as ReadonlyJsonValue;
  });

const payloadArb: fc.Arbitrary<ReadonlyJsonValue> = fc.oneof(
  fc.jsonValue() as fc.Arbitrary<ReadonlyJsonValue>,
  protoObjectArb,
  seedShapedArb,
);

describeWithDatabase('Property 14', () => {
  const db = useTestDatabase();
  let testApp: TestApp;
  let executor: DemoLabExecutor;
  let view: SessionView;

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [{ token: PrismaService, useValue: db().prisma }] });
    executor = testApp.moduleRef.get(DemoLabExecutor, { strict: false });
    const res = await request(testApp.server)
      .post('/sessions')
      .set('X-Session-Token', generateSessionToken())
      .send({});
    view = SessionView.parse(res.body);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // Feature: sanitarium-chaos, Property 14: The simulation is total and never faults the process
  // **Validates: Requirements 11.1, 11.3, 12.4, 12.5, 12.9, 37.1**
  it('returns a valid ExecutionResult for any JSON payload, seed and Treatment_State', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: 2 }),
        fc.constantFrom('VULNERABLE' as const, 'TREATED' as const),
        fc.nat({ max: 1000 }),
        fc.nat({ max: 1000 }),
        payloadArb,
        async (index, state, version, resetEpoch, payload) => {
          const patient = view.patients[index]!;
          await db().prisma.treatmentState.update({
            where: { patientId: patient.id },
            data: { state, version, resetEpoch },
          });
          const snapshot = JSON.stringify(payload);

          const draft = await executor.execute(
            {
              sessionId: view.sessionId,
              patient: { id: patient.id, seedKey: patient.seedKey },
              kind: 'ADVERSARIAL',
              payload,
            },
            { signal: new AbortController().signal },
          );

          const full = ExecutionResult.safeParse({
            ...draft,
            id: '00000000-0000-4000-8000-000000000014',
            examinationId: null,
            testCaseId: null,
            createdAt: new Date().toISOString(),
          });
          expect(full.error?.issues).toBeUndefined();
          expect(draft.meta.executionMode).toBe('DIRECT_SERVICE_INVOCATION');
          expect(draft.meta.executorKind).toBe('DEMO_LAB');
          expect(draft.meta).toMatchObject({
            treatmentState: state,
            treatmentVersion: version,
            resetEpoch,
          });
          expect(Buffer.byteLength(draft.body, 'utf8')).toBeLessThanOrEqual(8192);
          expect(Buffer.byteLength(draft.stackTrace ?? '', 'utf8')).toBeLessThanOrEqual(4096);
          // A simulated fault is a result: flatline exactly for the simulated 500.
          expect(draft.flatline).toBe(draft.status >= 500);
          expect(draft.flatline).toBe(draft.stackTrace !== null);
          if (!draft.bodyTruncated) expect(() => JSON.parse(draft.body) as unknown).not.toThrow();

          // The payload is unchanged and no prototype was polluted.
          expect(JSON.stringify(payload)).toBe(snapshot);
          expect(({} as Record<string, unknown>).polluted).toBeUndefined();
          expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(protoKeysBefore);
        },
      ),
    );
  });
});
