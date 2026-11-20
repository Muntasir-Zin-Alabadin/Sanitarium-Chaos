// Property 25 against PostgreSQL 16 (task 3.9; design 3.7.5, 3.11, 3.13, 6; Req 9.6, 11.4,
// 11.5, 11.6, 38.5, 38.19, 38.20, 38.21, 38.22, 38.23).
//
// Model-based: each run plays a random command sequence against the full Nest app and an
// in-memory model of every limit, interleaved with simulated restarts (close the app, boot a
// fresh one with the same config on the same database; testing.md). Counters under test:
// - the per-Session execution quota (ExecutionQuotaService.reserve and settle, batches of
//   concurrent reservations of one size),
// - the Session creation budget (concurrent `POST /sessions` with new tokens, plus resume),
// - the Gemini per-minute and per-day budget (concurrent GeminiBudget.tryConsume),
// - the in-memory overall request window (every non-health request), the only state that a
//   restart resets.
// Database windows are moved only through database time: rows are rewritten with
// `now() - interval` or keys computed in SQL for a past minute or day, never a mocked clock.
// Each run starts at least 15 s before the end of the database minute, so a real minute (and
// Pacific day) boundary cannot fall inside a run and the oracle stays exact.
import { ErrorEnvelope, generateSessionToken, type LimitInfo } from '@sanitarium/contracts';
import fc from 'fast-check';
import request from 'supertest';
import { OrphanInterruptionService } from '../../src/examination/orphan-interruption.service';
import { GeminiBudget, type GeminiAdmission } from '../../src/gemini/gemini-budget';
import { LeaseService } from '../../src/lease/lease.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  ExecutionQuotaService,
  type ExecutionReservation,
} from '../../src/session/execution-quota.service';
import { SessionService } from '../../src/session/session.service';
import { hashSessionToken } from '../../src/session/session-token-hash';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';

interface Limits {
  readonly geminiPerMinute: number;
  readonly geminiPerDay: number;
  readonly createPerMinute: number;
  readonly execPerDay: number;
  readonly window: number;
}

type Command =
  | { readonly t: 'gemini'; readonly k: number }
  | { readonly t: 'create'; readonly k: number }
  | { readonly t: 'resume' }
  | { readonly t: 'ping' }
  | { readonly t: 'health' }
  | { readonly t: 'reserve'; readonly k: number; readonly amount: number; readonly used: number }
  | { readonly t: 'ageCreations' }
  | { readonly t: 'endQuotaWindow' }
  | { readonly t: 'nextMinute' }
  | { readonly t: 'nextDay' }
  | { readonly t: 'restart' };

const limitsArb: fc.Arbitrary<Limits> = fc
  .record({
    geminiPerMinute: fc.integer({ min: 1, max: 3 }),
    extraDay: fc.integer({ min: 0, max: 3 }),
    createPerMinute: fc.integer({ min: 1, max: 3 }),
    execPerDay: fc.integer({ min: 2, max: 12 }),
    window: fc.integer({ min: 2, max: 8 }),
  })
  .map(({ extraDay, ...rest }) => ({ ...rest, geminiPerDay: rest.geminiPerMinute + extraDay }));

const commandArb: fc.Arbitrary<Command> = fc.oneof(
  {
    arbitrary: fc.record({ t: fc.constant('gemini' as const), k: fc.integer({ min: 1, max: 5 }) }),
    weight: 4,
  },
  {
    arbitrary: fc.record({ t: fc.constant('create' as const), k: fc.integer({ min: 1, max: 4 }) }),
    weight: 3,
  },
  { arbitrary: fc.constant({ t: 'resume' as const }), weight: 1 },
  { arbitrary: fc.constant({ t: 'ping' as const }), weight: 1 },
  { arbitrary: fc.constant({ t: 'health' as const }), weight: 1 },
  {
    arbitrary: fc
      .record({
        t: fc.constant('reserve' as const),
        k: fc.integer({ min: 1, max: 4 }),
        amount: fc.integer({ min: 1, max: 4 }),
        used: fc.integer({ min: 0, max: 4 }),
      })
      .map((c) => ({ ...c, used: Math.min(c.used, c.amount) })),
    weight: 4,
  },
  { arbitrary: fc.constant({ t: 'ageCreations' as const }), weight: 1 },
  { arbitrary: fc.constant({ t: 'endQuotaWindow' as const }), weight: 1 },
  { arbitrary: fc.constant({ t: 'nextMinute' as const }), weight: 1 },
  { arbitrary: fc.constant({ t: 'nextDay' as const }), weight: 1 },
  { arbitrary: fc.constant({ t: 'restart' as const }), weight: 3 },
);

/** In-memory model of every limit (counts within the current window). */
interface Model {
  window: number;
  recentCreations: number;
  execUsed: number;
  geminiDay: number;
  geminiMinute: number;
}

describeWithDatabase('Property 25 (database-backed counters across restarts)', () => {
  const db = useTestDatabase();
  const prisma = () => db().prisma;
  let current: TestApp | undefined;

  afterEach(async () => {
    await current?.close();
    current = undefined;
  });

  async function boot(limits: Limits): Promise<TestApp> {
    const testApp = await createTestApp({
      config: createTestConfig({
        GEMINI_MAX_PER_MINUTE: String(limits.geminiPerMinute),
        GEMINI_MAX_PER_DAY: String(limits.geminiPerDay),
        SESSION_CREATE_PER_MINUTE: String(limits.createPerMinute),
        EXECUTIONS_PER_SESSION_DAY: String(limits.execPerDay),
        REQUEST_WINDOW_PER_MINUTE: String(limits.window),
      }),
      overrides: [{ token: PrismaService, useValue: db().prisma }],
    });
    // Let the background startup work finish so it never overlaps the next restart.
    await testApp.app.get(OrphanInterruptionService).startupInterruption;
    await testApp.app.get(LeaseService).startupReclaim;
    return testApp;
  }

  /** Waits (process sleep only) until the database minute has at least 15 s left. */
  async function roomInCurrentMinute(): Promise<void> {
    const rows = await prisma().$queryRaw<{ s: number }[]>`
      SELECT extract(second FROM now())::float8 AS s`;
    const second = rows[0]!.s;
    if (second > 45) await new Promise((resolve) => setTimeout(resolve, (60.5 - second) * 1000));
  }

  async function geminiKeys(): Promise<{ day: string; minute: string }> {
    const rows = await prisma().$queryRaw<{ day: string; minute: string }[]>`
      SELECT to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS day,
             to_char(date_trunc('minute', now() AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI') AS minute`;
    return rows[0]!;
  }

  /** The database counters, read with database time (independent of the services). */
  async function observed(quotaSessionId: string): Promise<{
    recentCreations: number;
    execUsed: number;
    geminiDay: number;
    geminiMinute: number;
  }> {
    const [counts] = await prisma().$queryRaw<{ recent: number; exec_used: number }[]>`
      SELECT
        (SELECT count(*) FROM session WHERE created_at > now() - interval '60 seconds')::int AS recent,
        (SELECT CASE WHEN exec_window_start + interval '24 hours' > now() THEN exec_count ELSE 0 END
           FROM session WHERE id = ${quotaSessionId}::uuid)::int AS exec_used`;
    const keys = await geminiKeys();
    const rows = await prisma().$queryRaw<
      { day_count: number; minute_key: string; minute_count: number }[]
    >`
      SELECT day_count, minute_key, minute_count FROM gemini_quota WHERE day_key = ${keys.day}`;
    const row = rows[0];
    return {
      recentCreations: counts!.recent,
      execUsed: counts!.exec_used,
      geminiDay: row?.day_count ?? 0,
      geminiMinute: row !== undefined && row.minute_key === keys.minute ? row.minute_count : 0,
    };
  }

  function limitOf(res: request.Response): LimitInfo | undefined {
    expect(res.status).toBe(429);
    const envelope = ErrorEnvelope.parse(res.body);
    expect(envelope.error.code).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBe(String(envelope.error.retryAfterSeconds));
    return envelope.error.limit;
  }

  // Feature: sanitarium-chaos, Property 25: Database-backed counters survive restarts and never over-admit
  // **Validates: Requirements 9.6, 11.4, 11.5, 11.6, 38.5, 38.19, 38.20, 38.21, 38.22, 38.23**
  it('admits exactly what the model allows, across restarts and concurrent calls', async () => {
    let restarts = 0;
    let geminiRejected = 0;
    let createRejectedByBudget = 0;
    let quotaRejected = 0;
    let windowResetObserved = 0;

    await fc.assert(
      fc.asyncProperty(
        limitsArb,
        fc.array(commandArb, { minLength: 4, maxLength: 14 }),
        async (limits, commands) => {
          await roomInCurrentMinute();
          await prisma().$executeRaw`DELETE FROM session`;
          await prisma().$executeRaw`DELETE FROM gemini_quota`;
          await current?.close();
          current = await boot(limits);

          // The quota Session is created through the service (no request window) and aged
          // out of the creation window, so the creation budget starts empty.
          const quotaToken = generateSessionToken();
          const { sessionId: quotaSessionId } = await current.app
            .get(SessionService)
            .createOrResume(hashSessionToken(quotaToken));
          await prisma().$executeRaw`
            UPDATE session SET created_at = now() - interval '2 minutes'
            WHERE id = ${quotaSessionId}::uuid`;

          const model: Model = {
            window: 0,
            recentCreations: 0,
            execUsed: 0,
            geminiDay: 0,
            geminiMinute: 0,
          };
          /** True after a restart that happened while the request window was full. */
          let restartedWithFullWindow = false;

          /** Request window admissions for k concurrent counted requests. */
          const windowAdmit = (k: number): number => {
            const admitted = Math.min(k, limits.window - model.window);
            model.window += admitted;
            if (admitted > 0 && restartedWithFullWindow) {
              windowResetObserved += 1;
              restartedWithFullWindow = false;
            }
            return admitted;
          };

          for (const command of commands) {
            const app = current;
            switch (command.t) {
              case 'gemini': {
                const budget = app.app.get(GeminiBudget);
                const results: GeminiAdmission[] = await Promise.all(
                  Array.from({ length: command.k }, () => budget.tryConsume()),
                );
                const expected = Math.min(
                  command.k,
                  limits.geminiPerMinute - model.geminiMinute,
                  limits.geminiPerDay - model.geminiDay,
                );
                const admitted = results.filter((r) => r.admitted);
                expect(admitted).toHaveLength(expected);
                for (const r of results) {
                  if (!r.admitted) expect(r).toEqual({ admitted: false, reason: 'RATE_LIMIT' });
                }
                geminiRejected += command.k - expected;
                model.geminiMinute += expected;
                model.geminiDay += expected;
                break;
              }
              case 'create': {
                const responses = await Promise.all(
                  Array.from({ length: command.k }, () =>
                    request(app.server)
                      .post('/sessions')
                      .set(HEADER, generateSessionToken())
                      .send({}),
                  ),
                );
                const passedWindow = windowAdmit(command.k);
                const created = Math.min(
                  passedWindow,
                  limits.createPerMinute - model.recentCreations,
                );
                const byKind = { created: 0, memory: 0, database: 0 };
                for (const res of responses) {
                  if (res.status === 201) {
                    byKind.created += 1;
                    continue;
                  }
                  const limit = limitOf(res);
                  if (limit?.store === 'memory') {
                    expect(limit.name).toBe('overall_request_rate');
                    byKind.memory += 1;
                  } else {
                    expect([limit?.name, limit?.store, limit?.limit]).toEqual([
                      'session_creation_rate',
                      'database',
                      limits.createPerMinute,
                    ]);
                    byKind.database += 1;
                  }
                }
                expect(byKind).toEqual({
                  created,
                  memory: command.k - passedWindow,
                  database: passedWindow - created,
                });
                createRejectedByBudget += byKind.database;
                model.recentCreations += created;
                break;
              }
              case 'resume':
              case 'ping': {
                const res =
                  command.t === 'resume'
                    ? await request(app.server).post('/sessions').set(HEADER, quotaToken).send({})
                    : await request(app.server).get('/session').set(HEADER, quotaToken);
                if (windowAdmit(1) === 1) {
                  // Resume is never limited by the creation budget (Req 38.21).
                  expect(res.status).toBe(200);
                } else {
                  expect(limitOf(res)?.store).toBe('memory');
                }
                break;
              }
              case 'health': {
                // Exempt from the request window, even when it is full.
                const res = await request(app.server).get('/health/live');
                expect(res.status).toBe(200);
                break;
              }
              case 'reserve': {
                const quota = app.app.get(ExecutionQuotaService);
                const outcomes = await Promise.allSettled(
                  Array.from({ length: command.k }, () =>
                    quota.reserve(quotaSessionId, command.amount),
                  ),
                );
                const expected = Math.min(
                  command.k,
                  Math.floor((limits.execPerDay - model.execUsed) / command.amount),
                );
                const reservations: ExecutionReservation[] = [];
                for (const outcome of outcomes) {
                  if (outcome.status === 'fulfilled') reservations.push(outcome.value);
                  else expect((outcome.reason as { getStatus(): number }).getStatus()).toBe(429);
                }
                expect(reservations).toHaveLength(expected);
                // While every reservation is held, the window total never exceeds the limit.
                const held = await observed(quotaSessionId);
                expect(held.execUsed).toBe(model.execUsed + expected * command.amount);
                expect(held.execUsed).toBeLessThanOrEqual(limits.execPerDay);
                for (const reservation of reservations) {
                  for (let i = 0; i < command.used; i += 1) reservation.recordExecution();
                  await quota.settle(reservation);
                }
                quotaRejected += command.k - expected;
                model.execUsed += expected * command.used;
                break;
              }
              case 'ageCreations':
                await prisma().$executeRaw`
                  UPDATE session SET created_at = now() - interval '61 seconds'
                  WHERE created_at > now() - interval '60 seconds'`;
                model.recentCreations = 0;
                break;
              case 'endQuotaWindow':
                await prisma().$executeRaw`
                  UPDATE session SET exec_window_start = now() - interval '24 hours 1 second'
                  WHERE id = ${quotaSessionId}::uuid`;
                model.execUsed = 0;
                break;
              case 'nextMinute':
                await prisma().$executeRaw`
                  UPDATE gemini_quota SET minute_key =
                    to_char(date_trunc('minute', (now() - interval '1 minute') AT TIME ZONE 'UTC'),
                            'YYYY-MM-DD"T"HH24:MI')
                  WHERE day_key = to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD')`;
                model.geminiMinute = 0;
                break;
              case 'nextDay':
                await prisma().$executeRaw`
                  DELETE FROM gemini_quota
                  WHERE day_key <> to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD')`;
                await prisma().$executeRaw`
                  UPDATE gemini_quota SET
                    day_key = to_char((now() - interval '1 day') AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD'),
                    minute_key = to_char(date_trunc('minute', (now() - interval '1 day') AT TIME ZONE 'UTC'),
                                         'YYYY-MM-DD"T"HH24:MI')
                  WHERE day_key = to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD')`;
                model.geminiDay = 0;
                model.geminiMinute = 0;
                break;
              case 'restart':
                // Simulated restart: a fresh app on the same database. Only the in-memory
                // request window starts empty; the database counters are read as they are.
                await current.close();
                current = await boot(limits);
                restarts += 1;
                if (model.window >= limits.window) restartedWithFullWindow = true;
                model.window = 0;
                break;
            }

            // After every command the database counters equal the model and stay in limits.
            const seen = await observed(quotaSessionId);
            expect(seen).toEqual({
              recentCreations: model.recentCreations,
              execUsed: model.execUsed,
              geminiDay: model.geminiDay,
              geminiMinute: model.geminiMinute,
            });
            expect(seen.recentCreations).toBeLessThanOrEqual(limits.createPerMinute);
            expect(seen.execUsed).toBeLessThanOrEqual(limits.execPerDay);
            expect(seen.geminiDay).toBeLessThanOrEqual(limits.geminiPerDay);
            expect(seen.geminiMinute).toBeLessThanOrEqual(limits.geminiPerMinute);
          }
        },
      ),
      // Model-based sequences use the default 100 runs (testing.md); about 25 s locally.
      { numRuns: 100 },
    );

    // Non-vacuity: the runs restarted and hit every database limit at least once.
    expect(restarts).toBeGreaterThan(0);
    expect(geminiRejected).toBeGreaterThan(0);
    expect(createRejectedByBudget).toBeGreaterThan(0);
    expect(quotaRejected).toBeGreaterThan(0);
    // A full request window was emptied by a restart and admitted again.
    expect(windowResetObserved).toBeGreaterThan(0);
  }, 240_000);
});
