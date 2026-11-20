// Property 23 against PostgreSQL 16 (task 3.2; design 3.13; Req 38.13, 38.15). Random
// sequences of acquire, renew, release, reclaim, keep-alive renewal, restart and time
// advance run against LeaseService with a 200 ms TTL. Time advances only by waiting:
// expiry follows database now(), never a mocked clock. The oracle is an in-memory model of
// the lease rows and the owner tokens this process holds. Each operation is bracketed by
// two database clock reads (t0 before, t1 after); an expiry before t0 is certainly past and
// one after t1 is certainly ahead at the moment the statement ran. Expiries inside the
// bracket may go either way, and the model then adopts what the database did.
// keepAlive brackets every renewal the same way (no assumption about how fast the test
// process runs), and a counter requires that some keepAlive did outlive its original TTL.
import fc from 'fast-check';
import type { Logger } from 'pino';
import {
  LEASE_KINDS,
  LeaseService,
  type LeaseHandle,
  type LeaseKind,
} from '../../src/lease/lease.service';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';

const TTL_MS = 200;
const RENEW_INTERVAL_MS = 80;
const LIMIT = 3;
/** keepAlive renews at least this long before the current expiry (database time). */
const KEEPALIVE_SLACK_MS = 100;
/** Enough rounds to pass one TTL even when renewals run late (about 4 are needed). */
const KEEPALIVE_MAX_ROUNDS = 8;

/** A 200 ms TTL that still satisfies the startup invariants (design 3.9). */
const SHORT_TTL_ENV = {
  LEASE_TTL_MS: String(TTL_MS),
  LEASE_RENEW_INTERVAL_MS: String(RENEW_INTERVAL_MS),
  LEASE_RENEW_TIMEOUT_MS: '50',
  EXAM_MAX_MS: '150',
  JOB_MAX_MS: '150',
  FINALIZE_GRACE_MS: '20',
  GEMINI_TIMEOUT_MS: '50',
  EXEC_RESERVE_MS: '50',
  AUTOPSY_MAX_MS: '60',
  MAX_CONCURRENT_EXAMINATIONS: String(LIMIT),
  MAX_ACTIVE_JOBS: String(LIMIT),
} as const;

const silentLogger = { info: () => undefined, warn: () => undefined } as unknown as Logger;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Op =
  | { readonly op: 'acquire'; readonly kind: LeaseKind }
  | { readonly op: 'renew'; readonly pick: number }
  | { readonly op: 'release'; readonly pick: number }
  | { readonly op: 'reclaim'; readonly kind: LeaseKind | undefined }
  | { readonly op: 'keepAlive'; readonly pick: number }
  | { readonly op: 'advance'; readonly ms: number }
  | { readonly op: 'restart' };

const kindArb = fc.constantFrom<LeaseKind>(...LEASE_KINDS);
const pickArb = fc.nat({ max: 20 });

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { arbitrary: fc.record({ op: fc.constant('acquire' as const), kind: kindArb }), weight: 3 },
  { arbitrary: fc.record({ op: fc.constant('renew' as const), pick: pickArb }), weight: 2 },
  { arbitrary: fc.record({ op: fc.constant('release' as const), pick: pickArb }), weight: 1 },
  {
    arbitrary: fc.record({
      op: fc.constant('reclaim' as const),
      kind: fc.option(kindArb, { nil: undefined }),
    }),
    weight: 1,
  },
  { arbitrary: fc.record({ op: fc.constant('keepAlive' as const), pick: pickArb }), weight: 1 },
  {
    // Up to past one TTL, so some leases expire in database time and others do not.
    arbitrary: fc.record({
      op: fc.constant('advance' as const),
      ms: fc.integer({ min: 0, max: 260 }),
    }),
    weight: 2,
  },
  { arbitrary: fc.constant({ op: 'restart' as const }), weight: 1 },
);

interface RowModel {
  readonly kind: LeaseKind;
  /** expires_at in ms, as stored (ms precision is enough with strict bracket comparisons). */
  expiresAt: number;
}

interface LeaseRow {
  id: string;
  kind: LeaseKind;
  expires_at: Date;
}

describeWithDatabase('Property 23 (lease reclaim by database time)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaService => db().prisma as unknown as PrismaService;
  const config = createTestConfig(SHORT_TTL_ENV);
  const newService = (): LeaseService => new LeaseService(prisma(), config, silentLogger);

  const dbClock = async (): Promise<number> => {
    const [row] = await prisma().$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
    return row!.now.getTime();
  };
  // Timestamps arrive at millisecond precision; widening the bracket by 2 ms on each side
  // keeps "certainly expired" and "certainly unexpired" true whatever the sub-ms rounding.
  const before = async (): Promise<number> => (await dbClock()) - 2;
  const after = async (): Promise<number> => (await dbClock()) + 2;

  /** Database time and whether the lease row exists, read in one statement. */
  const probeLease = async (id: string): Promise<{ now: number; present: boolean }> => {
    const [row] = await prisma().$queryRaw<{ now: Date; present: boolean }[]>`
      SELECT now() AS now, EXISTS (SELECT 1 FROM lease WHERE id = ${id}::uuid) AS present`;
    return { now: row!.now.getTime(), present: row!.present };
  };

  /** keepAlive steps that showed a lease alive past its original expiry (non-vacuity). */
  let keepAliveSurvivals = 0;

  const readRows = (): Promise<LeaseRow[]> =>
    prisma().$queryRaw<LeaseRow[]>`
      SELECT id::text AS id, kind::text AS kind, expires_at FROM lease`;

  // Feature: sanitarium-chaos, Property 23: Lease reclaim depends only on database time and renewal
  // **Validates: Requirements 38.13, 38.15**
  it('never reclaims an unexpired lease, always reclaims an expired one, and keeps a renewed lease alive', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 8 }), async (ops) => {
        await prisma().$executeRaw`DELETE FROM lease`;
        let service = newService();
        /** What the model believes is in the lease table. */
        const rows = new Map<string, RowModel>();
        /** Owner tokens this process holds for rows that still exist. */
        const held = new Map<string, LeaseHandle>();
        /** Handles whose lease was released, refused on renew or reclaimed. */
        const lost: LeaseHandle[] = [];
        const loseHandle = (id: string): void => {
          const handle = held.get(id);
          if (handle === undefined) return;
          held.delete(id);
          lost.push(handle);
        };
        const pickHeld = (pick: number): LeaseHandle | undefined => {
          const list = [...held.values()];
          return list.length === 0 ? undefined : list[pick % list.length];
        };
        const pickAny = (pick: number): LeaseHandle | undefined => {
          const list = [...held.values(), ...lost];
          return list.length === 0 ? undefined : list[pick % list.length];
        };

        /**
         * Compares the table with the model. A row the model holds as unexpired at t1 must
         * still be there, unchanged; a row may vanish only when its expiry is not after t1;
         * after a reclaim of a kind, no row of that kind expired before t0 may remain.
         */
        const sync = async (
          t0: number,
          t1: number,
          reclaimed: readonly LeaseKind[],
        ): Promise<void> => {
          const actual = new Map((await readRows()).map((r) => [r.id, r]));
          for (const id of actual.keys()) expect(rows.has(id)).toBe(true);
          for (const [id, model] of [...rows.entries()]) {
            const row = actual.get(id);
            if (row === undefined) {
              expect(model.expiresAt).toBeLessThanOrEqual(t1);
              rows.delete(id);
              loseHandle(id);
              continue;
            }
            expect(row.expires_at.getTime()).toBe(model.expiresAt);
            if (reclaimed.includes(model.kind)) expect(model.expiresAt).toBeGreaterThanOrEqual(t0);
          }
        };

        for (const step of ops) {
          const t0 = await before();
          /** Kinds whose expired rows this step must have deleted (lazy or explicit reclaim). */
          let reclaimedKinds: readonly LeaseKind[] = [];

          switch (step.op) {
            case 'acquire': {
              const ofKind = [...rows.values()].filter((r) => r.kind === step.kind);
              const lease = await service.acquire(step.kind);
              const t1 = await after();
              const surelyLive = ofKind.filter((r) => r.expiresAt > t1).length;
              const maybeLive = ofKind.filter((r) => r.expiresAt >= t0).length;
              if (lease === null) {
                // Refused only when the slots may all be held by unexpired leases.
                expect(maybeLive).toBeGreaterThanOrEqual(LIMIT);
              } else {
                // Granted only when an unexpired-in-database-time slot was free.
                expect(surelyLive).toBeLessThan(LIMIT);
                const expiresAt = lease.expiresAt.getTime();
                expect(expiresAt).toBeGreaterThanOrEqual(t0 + TTL_MS - 1);
                expect(expiresAt).toBeLessThanOrEqual(t1 + TTL_MS + 1);
                rows.set(lease.id, { kind: step.kind, expiresAt });
                held.set(lease.id, lease);
              }
              reclaimedKinds = [step.kind];
              await sync(t0, t1, reclaimedKinds);
              break;
            }
            case 'renew': {
              const handle = pickAny(step.pick);
              if (handle === undefined) break;
              const owned = held.has(handle.id);
              const renewed = await service.renew(handle);
              const t1 = await after();
              if (!owned) {
                // A released, refused or reclaimed lease is never renewed again.
                expect(renewed).toBeNull();
              } else {
                const row = rows.get(handle.id)!;
                if (row.expiresAt < t0) expect(renewed).toBeNull();
                if (row.expiresAt > t1) expect(renewed).not.toBeNull();
                if (renewed === null) {
                  loseHandle(handle.id);
                } else {
                  const expiresAt = renewed.expiresAt.getTime();
                  expect(expiresAt).toBeGreaterThanOrEqual(t0 + TTL_MS - 1);
                  expect(expiresAt).toBeLessThanOrEqual(t1 + TTL_MS + 1);
                  row.expiresAt = expiresAt;
                  held.set(handle.id, renewed);
                }
              }
              await sync(t0, t1, []);
              break;
            }
            case 'release': {
              const handle = pickAny(step.pick);
              if (handle === undefined) break;
              const owned = held.has(handle.id);
              const row = rows.get(handle.id);
              const released = await service.release(handle);
              const t1 = await after();
              // Release deletes the row carrying this owner token while it still exists
              // (expired or not) and nothing otherwise. A handle lost to a refused renew
              // still matches its expired, not yet reclaimed row; deleting that row is
              // what a reclaim would do. A handle whose row was released or reclaimed
              // deletes nothing.
              expect(released).toBe(row !== undefined);
              if (row !== undefined) {
                // A lost handle can only release a row that is expired in database time.
                if (!owned) expect(row.expiresAt).toBeLessThanOrEqual(t1);
                rows.delete(handle.id);
                loseHandle(handle.id);
              }
              await sync(t0, t1, []);
              break;
            }
            case 'reclaim': {
              const scope = [...rows.values()].filter(
                (r) => step.kind === undefined || r.kind === step.kind,
              );
              const count = await service.reclaimExpired(step.kind);
              const t1 = await after();
              expect(count).toBeGreaterThanOrEqual(scope.filter((r) => r.expiresAt < t0).length);
              expect(count).toBeLessThanOrEqual(scope.filter((r) => r.expiresAt <= t1).length);
              reclaimedKinds = step.kind === undefined ? LEASE_KINDS : [step.kind];
              await sync(t0, t1, reclaimedKinds);
              break;
            }
            case 'keepAlive': {
              // The owner renews about once per renewal interval until database time is
              // past the lease's original expiry. Every renewal is bracketed by database
              // clock reads like the `renew` step, so the oracle stays exact however late
              // a loaded machine runs the renewal: an expiry before the bracket must be
              // refused, one after it must be extended. The wait before each renewal
              // leaves KEEPALIVE_SLACK_MS before the current expiry, so on a normal
              // machine every renewal lands in time and the lease outlives its TTL.
              const handle = pickHeld(step.pick);
              if (handle === undefined) break;
              const row = rows.get(handle.id)!;
              const original = row.expiresAt;
              let current = handle;
              for (let round = 0; round < KEEPALIVE_MAX_ROUNDS; round += 1) {
                const probe = await probeLease(handle.id);
                // Never gone while unexpired in database time.
                if (row.expiresAt > probe.now + 2) expect(probe.present).toBe(true);
                if (probe.now > original + 2) {
                  // Database time is certainly past the original expiry: alive here
                  // means the renewals kept it alive (Req 38.13, 38.15).
                  if (probe.present && row.expiresAt > probe.now + 2) keepAliveSurvivals += 1;
                  break;
                }
                const wait = Math.min(
                  RENEW_INTERVAL_MS,
                  row.expiresAt - probe.now - KEEPALIVE_SLACK_MS,
                );
                await sleep(Math.max(0, wait));
                const r0 = await before();
                const renewed = await service.renew(current);
                const r1 = await after();
                if (row.expiresAt < r0) expect(renewed).toBeNull();
                if (row.expiresAt > r1) expect(renewed).not.toBeNull();
                if (renewed === null) {
                  loseHandle(handle.id);
                  break;
                }
                const expiresAt = renewed.expiresAt.getTime();
                expect(expiresAt).toBeGreaterThanOrEqual(r0 + TTL_MS - 1);
                expect(expiresAt).toBeLessThanOrEqual(r1 + TTL_MS + 1);
                row.expiresAt = expiresAt;
                current = renewed;
                held.set(handle.id, renewed);
              }
              await sync(t0, await after(), []);
              break;
            }
            case 'advance': {
              await sleep(step.ms);
              await sync(t0, await after(), []);
              break;
            }
            case 'restart': {
              // A fresh LeaseService is a new process: it holds no owner tokens and
              // reclaims expired leases at startup (Req 38.15).
              service = newService();
              service.onApplicationBootstrap();
              await service.startupReclaim;
              for (const id of [...held.keys()]) held.delete(id);
              reclaimedKinds = LEASE_KINDS;
              await sync(t0, await after(), reclaimedKinds);
              break;
            }
          }
        }
      }),
      // Each run waits on real 200 ms TTLs in database time; 40 runs keep it under 90 s.
      {
        numRuns: 40,
        // Regression: release by a handle whose renew was refused while its expired row
        // still exists (the full-suite flake: a late renew made this path load-dependent).
        examples: [
          [
            [
              { op: 'acquire', kind: 'EXAMINATION' },
              { op: 'advance', ms: 260 },
              { op: 'renew', pick: 0 },
              { op: 'release', pick: 0 },
            ],
          ],
        ],
      },
    );
    // The renewal clause must have been exercised, not only skipped or lost to load.
    expect(keepAliveSurvivals).toBeGreaterThan(0);
  }, 180_000);
});
