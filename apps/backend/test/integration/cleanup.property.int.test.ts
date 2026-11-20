// Property 22 against PostgreSQL 16 (task 3.12; design 3.4, 5.4; Req 4.2, 4.3, 4.5, 4.7, 20.4).
// Each run builds Sessions with random expiry times (set in SQL relative to database
// now(): expired by 0 s to 1 h, or active for 30 s to 1 h) and random dependent rows (an
// Examination with a TestCase, ExecutionResult, Finding, AutopsyReport, Verify Cure attempt
// with its evidence result, and a ResetEvent), makes the cleanup due, and then races 1 to 4
// `CleanupService.runOnce()` claims on two Prisma clients against activity extensions of
// random Sessions (`expires_at = now() + 1 h`, the effect of a meaningful request). No clock
// is mocked. The oracle is independent SQL over the rows the run created:
// - exactly one claim runs, the others are `not_due`, and a later claim is `not_due`;
// - only Sessions expired before the race may disappear, never one active for 30 s or more,
//   and never one whose extension committed (the DELETE re-checks `expires_at <= now()`);
// - at most the batch size is deleted, and fewer only when every untouched expired Session
//   is gone (the batch is never cut short while candidates remain);
// - no dependent row is left without its Session, and surviving Sessions keep every row.
import { randomUUID } from 'node:crypto';
import { generateSessionToken } from '@sanitarium/contracts';
import fc from 'fast-check';
import type { Logger } from 'pino';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { CleanupService, type CleanupOutcome } from '../../src/session/cleanup.service';
import { hashSessionToken } from '../../src/session/session-token-hash';
import { SessionService } from '../../src/session/session.service';
import { insertFinding } from '../helpers/finding-fixture';
import { createTestConfig } from '../helpers/test-config';
import {
  createTestPrismaClient,
  describeWithDatabase,
  useTestDatabase,
} from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const silentLogger = { info: () => undefined, warn: () => undefined } as unknown as Logger;

/** Tables whose rows belong to a Session (all cascade from `session`). */
const DEPENDENT_TABLES = [
  'patient',
  'treatment_state',
  'reset_event',
  'examination',
  'test_case',
  'execution_result',
  'finding',
  'autopsy_report',
  'verification_attempt',
] as const;

interface SessionSpec {
  /** Seconds from database now: <= 0 expired (0 = expires exactly now), >= 30 active. */
  readonly offsetSeconds: number;
  readonly history: boolean;
  readonly extend: boolean;
  /** Real-time delay before the extension, so it lands before, during or after the run. */
  readonly extendDelayMs: number;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const sessionArb: fc.Arbitrary<SessionSpec> = fc.record({
  offsetSeconds: fc.oneof(
    fc.constant(0),
    fc.integer({ min: -3600, max: -1 }),
    fc.integer({ min: 30, max: 3600 }),
  ),
  history: fc.boolean(),
  extend: fc.boolean(),
  extendDelayMs: fc.integer({ min: 0, max: 25 }),
});

const runArb = fc.record({
  sessions: fc.array(sessionArb, { minLength: 1, maxLength: 8 }),
  batch: fc.integer({ min: 1, max: 5 }),
  claims: fc.integer({ min: 1, max: 4 }),
});

describeWithDatabase('Property 22 (cleanup bounds and safety)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaClient => db().prisma;
  let testApp: TestApp;
  let other: PrismaClient;

  beforeAll(async () => {
    testApp = await createTestApp({
      config: createTestConfig(),
      overrides: [{ token: PrismaService, useValue: prisma() }],
    });
    other = createTestPrismaClient(db().database.url);
  });

  afterAll(async () => {
    await other?.$disconnect();
    await testApp?.close();
  });

  /** Dependent rows per Session id, read with independent SQL. */
  async function dependentCounts(): Promise<Map<string, number>> {
    const union = DEPENDENT_TABLES.map((t) => `SELECT session_id FROM ${t}`).join(' UNION ALL ');
    const rows = await prisma().$queryRawUnsafe<{ id: string; n: number }[]>(
      `SELECT session_id::text AS id, count(*)::int AS n FROM (${union}) d GROUP BY session_id`,
    );
    return new Map(rows.map((r) => [r.id, r.n]));
  }

  async function orphanRows(): Promise<number> {
    const parts = DEPENDENT_TABLES.map(
      (t) =>
        `(SELECT count(*) FROM ${t} x WHERE NOT EXISTS (SELECT 1 FROM session s WHERE s.id = x.session_id))`,
    );
    const [row] = await prisma().$queryRawUnsafe<{ n: number }[]>(
      `SELECT (${parts.join(' + ')})::int AS n`,
    );
    return row!.n;
  }

  /** One Examination with every kind of child row (Finding, Autopsy, Verify Cure, reset). */
  async function addHistory(sessionId: string): Promise<void> {
    const patient = await prisma().patient.findFirstOrThrow({ where: { sessionId } });
    const exam = await prisma().examination.create({
      data: {
        sessionId,
        patientId: patient.id,
        clientRequestId: randomUUID(),
        status: 'COMPLETED',
        resetEpoch: 0,
        treatmentVersionAtStart: 0,
      },
      select: { id: true },
    });
    const { findingId } = await insertFinding(prisma(), {
      sessionId,
      patientId: patient.id,
      examinationId: exam.id,
      ordinal: 1,
      payload: { username: 'synthetic' },
      isPrimary: true,
      failureClass: 'UNEXPECTED_CRASH',
    });
    await prisma().$executeRaw`
      INSERT INTO autopsy_report (session_id, finding_id, source, report)
      VALUES (${sessionId}::uuid, ${findingId}::uuid, 'DETERMINISTIC_FALLBACK'::gen_source, '{}'::jsonb)`;
    const [attempt] = await prisma().$queryRaw<{ id: string }[]>`
      INSERT INTO verification_attempt (session_id, patient_id, finding_id, result, assertions,
        before_result_id, replay_result_id, baseline_result_id, execution_modes,
        treatment_state, treatment_version, reset_epoch)
      VALUES (${sessionId}::uuid, ${patient.id}::uuid, ${findingId}::uuid, 'FAIL'::verify_result,
        '[]'::jsonb, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '{}'::jsonb,
        'VULNERABLE'::treatment_kind, 0, 0)
      RETURNING id::text AS id`;
    await prisma().$executeRaw`
      INSERT INTO execution_result (session_id, patient_id, verification_id, kind, status, body,
        body_truncated, headers, latency_ms, flatline, executor_kind, execution_mode,
        treatment_state, treatment_version, reset_epoch)
      VALUES (${sessionId}::uuid, ${patient.id}::uuid, ${attempt!.id}::uuid,
        'VERIFY_REPLAY'::exec_kind, 500, '{}', false, '{}'::jsonb, 1, true, 'DEMO_LAB',
        'DIRECT_SERVICE_INVOCATION'::exec_mode, 'VULNERABLE'::treatment_kind, 0, 0)`;
    await prisma().$executeRaw`
      INSERT INTO reset_event (session_id, patient_id, previous_state, previous_version,
        previous_reset_epoch)
      VALUES (${sessionId}::uuid, ${patient.id}::uuid, 'TREATED'::treatment_kind, 1, 0)`;
  }

  const counters = { batchBound: 0, extensionWon: 0, extensionLost: 0, raced: 0, history: 0 };

  // Feature: sanitarium-chaos, Property 22: Cleanup never deletes active Sessions and respects its bounds
  // **Validates: Requirements 4.2, 4.3, 4.5, 4.7, 20.4**
  it('deletes only expired Sessions, at most one batch, with all dependents, in exactly one run', async () => {
    const sessionsService = testApp.app.get(SessionService);
    const appCleanup = testApp.app.get(CleanupService);

    await fc.assert(
      fc.asyncProperty(runArb, async ({ sessions, batch, claims }) => {
        await prisma().$executeRaw`DELETE FROM session`;
        await prisma().$executeRaw`
          UPDATE maintenance_state SET next_run_at = now() + interval '1 day', lease_until = now()
          WHERE key = 'cleanup'`;

        const ids: string[] = [];
        for (const spec of sessions) {
          const { sessionId } = await sessionsService.createOrResume(
            hashSessionToken(generateSessionToken()),
          );
          if (spec.history) {
            await addHistory(sessionId);
            counters.history += 1;
          }
          await prisma().$executeRaw`
            UPDATE session SET expires_at = now() + make_interval(secs => ${spec.offsetSeconds}::double precision)
            WHERE id = ${sessionId}::uuid`;
          ids.push(sessionId);
        }
        // Creating a Session starts a (parked, so not due) background run; let it settle.
        await appCleanup.idle();
        const before = await dependentCounts();

        const config = createTestConfig({ CLEANUP_BATCH: String(batch) });
        const services = [
          new CleanupService(prisma() as unknown as PrismaService, config, silentLogger),
          new CleanupService(other as unknown as PrismaService, config, silentLogger),
        ];
        await prisma().$executeRaw`
          UPDATE maintenance_state SET next_run_at = now(), lease_until = now() WHERE key = 'cleanup'`;

        // Race the claims against activity extensions (each on the other pool).
        const claimRuns: Promise<CleanupOutcome>[] = Array.from({ length: claims }, (_, i) =>
          services[i % 2]!.runOnce(),
        );
        const extensions: Promise<number>[] = sessions.map((spec, i) =>
          spec.extend
            ? sleep(spec.extendDelayMs).then(
                () => (i % 2 === 0 ? other : prisma()).$executeRaw`
                  UPDATE session SET expires_at = now() + interval '1 hour' WHERE id = ${ids[i]!}::uuid`,
              )
            : Promise.resolve(0),
        );
        const [outcomes, extended] = await Promise.all([
          Promise.all(claimRuns),
          Promise.all(extensions),
        ]);
        if (claims > 1) counters.raced += 1;

        // Exactly one run within the interval, and no second one afterwards.
        const done = outcomes.filter((o) => o.status === 'done');
        expect(done).toHaveLength(1);
        expect(outcomes.filter((o) => o.status === 'not_due')).toHaveLength(claims - 1);
        expect(await services[1]!.runOnce()).toEqual({ status: 'not_due' });

        const present = new Set(
          (await prisma().$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM session`).map(
            (r) => r.id,
          ),
        );
        const deleted = ids.filter((id) => !present.has(id));
        const run = done[0] as Extract<CleanupOutcome, { status: 'done' }>;
        expect(run.sessions).toBe(deleted.length);
        expect(deleted.length).toBeLessThanOrEqual(batch);

        let untouchedExpired = 0;
        let untouchedExpiredLeft = 0;
        sessions.forEach((spec, i) => {
          const id = ids[i]!;
          const gone = !present.has(id);
          // Never delete a Session that was active (by database time) for the whole run.
          if (spec.offsetSeconds > 0) expect(gone).toBe(false);
          // An extension that committed made the Session active: the re-check keeps it.
          if (extended[i] === 1) expect(gone).toBe(false);
          if (spec.offsetSeconds <= 0 && spec.extend) {
            if (gone) counters.extensionLost += 1;
            else counters.extensionWon += 1;
          }
          if (spec.offsetSeconds <= 0 && !spec.extend) {
            untouchedExpired += 1;
            if (!gone) untouchedExpiredLeft += 1;
          }
        });
        // The batch is not cut short while untouched expired Sessions remain.
        if (deleted.length < batch) expect(untouchedExpiredLeft).toBe(0);
        if (deleted.length === batch && untouchedExpired > batch) counters.batchBound += 1;

        // Dependents: none orphaned, none of a deleted Session left, survivors unchanged.
        expect(await orphanRows()).toBe(0);
        const after = await dependentCounts();
        for (const id of ids) {
          if (present.has(id)) expect(after.get(id)).toBe(before.get(id));
          else expect(after.get(id)).toBeUndefined();
        }
      }),
      { numRuns: 100 },
    );

    // The bound, both race outcomes, concurrent claims and dependent rows were exercised.
    expect(counters.batchBound).toBeGreaterThan(0);
    expect(counters.extensionWon).toBeGreaterThan(0);
    expect(counters.extensionLost).toBeGreaterThan(0);
    expect(counters.raced).toBeGreaterThan(0);
    expect(counters.history).toBeGreaterThan(0);
  }, 180_000);
});
