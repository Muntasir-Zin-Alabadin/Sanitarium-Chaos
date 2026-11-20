// Property 21 against PostgreSQL 16 (task 3.11; design 3.4; Req 3.2, 3.3, 3.6, 3.7, 25.3).
// Random sequences of meaningful events (Admission), non-meaningful events (GET /session,
// GET /patients, resume through POST /sessions, /health/live) and database-time moves run
// against the full app. Time moves only in SQL: the Session's timestamps are shifted back
// with `- make_interval(...)`, which is the same as database time moving forward; no clock
// is mocked. The oracle is an in-memory model of "seconds since last activity" and
// "seconds until expiry". Moves are multiples of 70 s, so every model value stays at least
// 20 s away from the 300 s throttle and from the expiry instant; the few seconds of real
// time a run takes can never flip a prediction.
import { generateSessionToken, SessionView } from '@sanitarium/contracts';
import fc from 'fast-check';
import request from 'supertest';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { hashSessionToken } from '../../src/session/session-token-hash';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
/** Database-time moves are multiples of this (see the header comment). */
const MOVE_UNIT_SECONDS = 70;
/** Tolerance for real time elapsed during a run when comparing model and row. */
const DRIFT_SECONDS = 10;

type Step =
  | { readonly op: 'meaningful'; readonly patient: number }
  | { readonly op: 'read'; readonly kind: 'session' | 'patients' | 'resume' | 'health' }
  | { readonly op: 'advance'; readonly units: number };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  {
    arbitrary: fc.record({
      op: fc.constant('meaningful' as const),
      patient: fc.integer({ min: 0, max: 2 }),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      op: fc.constant('read' as const),
      kind: fc.constantFrom(
        'session' as const,
        'patients' as const,
        'resume' as const,
        'health' as const,
      ),
    }),
    weight: 2,
  },
  {
    // Short moves exercise the throttle (280 s and 350 s straddle 300 s); long ones
    // straddle the 24 h expiry (1234 units leave 20 s, 1235 units are 50 s past it).
    arbitrary: fc.record({
      op: fc.constant('advance' as const),
      units: fc.oneof(
        { arbitrary: fc.integer({ min: 1, max: 6 }), weight: 3 },
        { arbitrary: fc.integer({ min: 1200, max: 1240 }), weight: 1 },
      ),
    }),
    weight: 3,
  },
);

interface SessionRow {
  id: string;
  last_activity_at: Date;
  expires_at: Date;
  active: boolean;
  ago: number;
  left: number;
  span: number;
}

describeWithDatabase('Property 21 (activity and expiry follow database time)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaClient => db().prisma;
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({
      config: createTestConfig(),
      overrides: [{ token: PrismaService, useValue: prisma() }],
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const dbClock = async (): Promise<number> => {
    const [row] = await prisma().$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
    return row!.now.getTime();
  };

  const readRow = async (tokenHash: string): Promise<SessionRow> => {
    const rows = await prisma().$queryRaw<SessionRow[]>`
      SELECT id::text AS id, last_activity_at, expires_at, expires_at > now() AS active,
             extract(epoch FROM now() - last_activity_at)::float8 AS ago,
             extract(epoch FROM expires_at - now())::float8 AS left,
             extract(epoch FROM expires_at - last_activity_at)::float8 AS span
      FROM session WHERE token_hash = ${tokenHash}`;
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };

  const counters = { writes: 0, throttled: 0, expiredMeaningful: 0, expiredReads: 0, recreated: 0 };

  // Feature: sanitarium-chaos, Property 21: Activity and expiry follow database time
  // **Validates: Requirements 3.2, 3.3, 3.6, 3.7, 25.3**
  it('keeps a Session active exactly while expiresAt > now and writes activity only when meaningful and not throttled', async () => {
    const throttleSeconds = testApp.config.ACTIVITY_THROTTLE_MS / 1000;
    const ttlSeconds = testApp.config.SESSION_TTL_HOURS * 3600;
    // The 70 s grid margins above assume the documented defaults.
    expect(throttleSeconds).toBe(300);
    expect(ttlSeconds).toBe(86_400);

    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 10 }), async (steps) => {
        const token = generateSessionToken();
        const tokenHash = hashSessionToken(token);
        const server = testApp.server;

        /** Creates the Session (201) and checks expiry = creation time + 24 h. */
        const create = async (expected: 201): Promise<string[]> => {
          const t0 = (await dbClock()) - 2;
          const res = await request(server).post('/sessions').set(HEADER, token).send({});
          const t1 = (await dbClock()) + 2;
          expect(res.status).toBe(expected);
          const row = await readRow(tokenHash);
          expect(row.active).toBe(true);
          expect(row.span).toBe(ttlSeconds);
          expect(row.last_activity_at.getTime()).toBeGreaterThanOrEqual(t0);
          expect(row.last_activity_at.getTime()).toBeLessThanOrEqual(t1);
          return SessionView.parse(res.body).patients.map((p) => p.id);
        };

        let patients = await create(201);
        /** The model: seconds since the last activity write and until expiry. */
        let lastAgo = 0;
        let expiresIn = ttlSeconds;
        const active = (): boolean => expiresIn > 0;

        for (const step of steps) {
          const before = await readRow(tokenHash);
          switch (step.op) {
            case 'meaningful': {
              const t0 = (await dbClock()) - 2;
              const res = await request(server)
                .post(`/patients/${patients[step.patient]!}/admit`)
                .set(HEADER, token)
                .send({});
              const t1 = (await dbClock()) + 2;
              expect(res.status).toBe(active() ? 200 : 401);
              const after = await readRow(tokenHash);
              const writes = active() && lastAgo > throttleSeconds;
              if (writes) {
                // last activity = database now, expiry = now + 24 h.
                expect(after.last_activity_at.getTime()).toBeGreaterThanOrEqual(t0);
                expect(after.last_activity_at.getTime()).toBeLessThanOrEqual(t1);
                expect(after.span).toBe(ttlSeconds);
                // Two writes are never closer than the throttle interval (database time).
                expect(
                  after.last_activity_at.getTime() - before.last_activity_at.getTime(),
                ).toBeGreaterThan(throttleSeconds * 1000);
                lastAgo = 0;
                expiresIn = ttlSeconds;
                counters.writes += 1;
              } else {
                expect(after.last_activity_at.getTime()).toBe(before.last_activity_at.getTime());
                expect(after.expires_at.getTime()).toBe(before.expires_at.getTime());
                if (active()) counters.throttled += 1;
                else counters.expiredMeaningful += 1;
              }
              break;
            }
            case 'read': {
              if (step.kind === 'resume') {
                if (active()) {
                  const res = await request(server).post('/sessions').set(HEADER, token).send({});
                  expect(res.status).toBe(200);
                  expect(SessionView.parse(res.body).sessionId).toBe(before.id);
                } else {
                  // An expired Session is not resumed: the token gets a new Session.
                  patients = await create(201);
                  expect((await readRow(tokenHash)).id).not.toBe(before.id);
                  lastAgo = 0;
                  expiresIn = ttlSeconds;
                  counters.recreated += 1;
                  break;
                }
              } else if (step.kind === 'health') {
                expect((await request(server).get('/health/live')).status).toBe(200);
              } else {
                const path = step.kind === 'session' ? '/session' : '/patients';
                const res = await request(server).get(path).set(HEADER, token);
                expect(res.status).toBe(active() ? 200 : 401);
                if (!active()) counters.expiredReads += 1;
              }
              const after = await readRow(tokenHash);
              expect(after.last_activity_at.getTime()).toBe(before.last_activity_at.getTime());
              expect(after.expires_at.getTime()).toBe(before.expires_at.getTime());
              break;
            }
            case 'advance': {
              const seconds = step.units * MOVE_UNIT_SECONDS;
              await prisma().$executeRaw`
                UPDATE session
                SET created_at = created_at - make_interval(secs => ${seconds}::double precision),
                    last_activity_at = last_activity_at - make_interval(secs => ${seconds}::double precision),
                    expires_at = expires_at - make_interval(secs => ${seconds}::double precision)
                WHERE id = ${before.id}::uuid`;
              lastAgo += seconds;
              expiresIn -= seconds;
              break;
            }
          }

          // Active exactly when expires_at > now (database time), as the model predicts.
          const row = await readRow(tokenHash);
          expect(row.active).toBe(active());
          expect(Math.abs(row.ago - lastAgo)).toBeLessThan(DRIFT_SECONDS);
          expect(Math.abs(row.left - expiresIn)).toBeLessThan(DRIFT_SECONDS);
        }
      }),
      { numRuns: 100 },
    );

    // Every clause was exercised, not skipped.
    expect(counters.writes).toBeGreaterThan(0);
    expect(counters.throttled).toBeGreaterThan(0);
    expect(counters.expiredMeaningful).toBeGreaterThan(0);
    expect(counters.expiredReads).toBeGreaterThan(0);
    expect(counters.recreated).toBeGreaterThan(0);
  }, 180_000);
});
