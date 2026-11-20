// Property 24 against PostgreSQL 16 (task 3.3; design 3.13; Req 38.10, 38.16, 38.17).
// Three LeaseService instances, each with its own Prisma client and connection pool, stand
// in for three processes sharing one database. Each run seeds expired leases (database
// time: `now() - 5 s`), then plays rounds of operations that all start at once
// (Promise.all): acquire, renew and release by the owner, by a forged token, by the token
// of another lease and by a former owner, explicit reclaim, and concurrent counts of
// unexpired leases. The TTL is the default 120 s, so no lease acquired during a run expires
// and the oracle is exact: an in-memory model of the rows and the tokens each lease has.
// The fixed oracle is the slot arithmetic: in a round, every acquire up to the free slots
// at its start must succeed, and grants never exceed the free slots plus the slots that
// owners release in that round.
import fc from 'fast-check';
import type { Logger } from 'pino';
import {
  LEASE_KINDS,
  LeaseService,
  newOwnerToken,
  type LeaseHandle,
  type LeaseKind,
} from '../../src/lease/lease.service';
import type { PrismaService } from '../../src/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { createTestConfig } from '../helpers/test-config';
import {
  createTestPrismaClient,
  describeWithDatabase,
  useTestDatabase,
} from '../helpers/test-database';

const PROCESSES = 3;

const silentLogger = { info: () => undefined, warn: () => undefined } as unknown as Logger;

/** Who presents the handle: its owner, a random token, or the token of another lease. */
type Presenter = 'owner' | 'forged' | 'swapped';

type RoundOp =
  | { readonly op: 'acquire'; readonly proc: number; readonly kind: LeaseKind }
  | {
      readonly op: 'renew' | 'release';
      readonly proc: number;
      readonly pick: number;
      readonly who: Presenter;
    }
  | { readonly op: 'reclaim'; readonly proc: number; readonly kind: LeaseKind | undefined }
  | { readonly op: 'observe'; readonly proc: number };

interface RunInput {
  readonly limits: Readonly<Record<LeaseKind, number>>;
  readonly expiredKinds: readonly LeaseKind[];
  readonly rounds: readonly (readonly RoundOp[])[];
}

const kindArb = fc.constantFrom<LeaseKind>(...LEASE_KINDS);
const procArb = fc.nat({ max: PROCESSES - 1 });
const presenterArb: fc.Arbitrary<Presenter> = fc.oneof(
  { arbitrary: fc.constant('owner' as const), weight: 3 },
  { arbitrary: fc.constant('forged' as const), weight: 1 },
  { arbitrary: fc.constant('swapped' as const), weight: 1 },
);

const roundOpArb: fc.Arbitrary<RoundOp> = fc.oneof(
  {
    arbitrary: fc.record({ op: fc.constant('acquire' as const), proc: procArb, kind: kindArb }),
    weight: 4,
  },
  {
    arbitrary: fc.record({
      op: fc.constantFrom('renew' as const, 'release' as const),
      proc: procArb,
      pick: fc.nat({ max: 30 }),
      who: presenterArb,
    }),
    weight: 4,
  },
  {
    arbitrary: fc.record({
      op: fc.constant('reclaim' as const),
      proc: procArb,
      kind: fc.option(kindArb, { nil: undefined }),
    }),
    weight: 1,
  },
  { arbitrary: fc.record({ op: fc.constant('observe' as const), proc: procArb }), weight: 1 },
);

const runArb: fc.Arbitrary<RunInput> = fc.record({
  limits: fc.record({
    EXAMINATION: fc.integer({ min: 1, max: 3 }),
    JOB: fc.integer({ min: 1, max: 3 }),
  }),
  expiredKinds: fc.array(kindArb, { maxLength: 3 }),
  rounds: fc.array(fc.array(roundOpArb, { minLength: 1, maxLength: 8 }), {
    minLength: 1,
    maxLength: 4,
  }),
});

interface LeaseRow {
  id: string;
  kind: LeaseKind;
  owner_token: string;
  expires_at: Date;
  live: boolean;
}

/** What one planned operation must return, decided before the round starts. */
type Plan =
  | { readonly op: 'acquire'; readonly proc: number; readonly kind: LeaseKind }
  | { readonly op: 'renewLive'; readonly proc: number; readonly handle: LeaseHandle }
  | { readonly op: 'releaseLive'; readonly proc: number; readonly handle: LeaseHandle }
  | { readonly op: 'renewFails'; readonly proc: number; readonly handle: LeaseHandle }
  | { readonly op: 'releaseFails'; readonly proc: number; readonly handle: LeaseHandle }
  | {
      readonly op: 'releaseExpired';
      readonly proc: number;
      readonly handle: LeaseHandle;
      readonly contested: boolean;
    }
  | { readonly op: 'reclaim'; readonly proc: number; readonly kind: LeaseKind | undefined }
  | { readonly op: 'observe'; readonly proc: number };

describeWithDatabase('Property 24 (lease ownership and slot limit under concurrency)', () => {
  const db = useTestDatabase();
  /** One Prisma client (own pool) per simulated process. */
  let clients: PrismaClient[] = [];

  beforeAll(() => {
    clients = Array.from({ length: PROCESSES }, () => createTestPrismaClient(db().database.url));
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  const asPrisma = (client: PrismaClient): PrismaService => client as unknown as PrismaService;

  const readRows = (): Promise<LeaseRow[]> =>
    db().prisma.$queryRaw<LeaseRow[]>`
      SELECT id::text AS id, kind::text AS kind, owner_token, expires_at,
             expires_at > now() AS live
      FROM lease`;

  const seedExpired = async (kind: LeaseKind): Promise<LeaseHandle> => {
    const ownerToken = newOwnerToken();
    const [row] = await db().prisma.$queryRaw<{ id: string; expires_at: Date }[]>`
      INSERT INTO lease (id, kind, owner_token, ref_id, expires_at, created_at)
      VALUES (gen_random_uuid(), ${kind}::lease_kind, ${ownerToken}, NULL,
              now() - make_interval(secs => 5), now() - make_interval(secs => 125))
      RETURNING id::text AS id, expires_at`;
    return { id: row!.id, kind, ownerToken, expiresAt: row!.expires_at };
  };

  // Feature: sanitarium-chaos, Property 24: Leases honor ownership and the slot limit under concurrency
  // **Validates: Requirements 38.10, 38.16, 38.17**
  it('never exceeds the slot limit and lets only the owner token renew or release', async () => {
    await fc.assert(
      fc.asyncProperty(runArb, async ({ limits, expiredKinds, rounds }) => {
        await db().prisma.$executeRaw`DELETE FROM lease`;
        const config = createTestConfig({
          MAX_CONCURRENT_EXAMINATIONS: String(limits.EXAMINATION),
          MAX_ACTIVE_JOBS: String(limits.JOB),
        });
        // No lease acquired during a run may expire, or the oracle would not be exact.
        expect(config.LEASE_TTL_MS).toBeGreaterThanOrEqual(60_000);
        const services = clients.map(
          (client) => new LeaseService(asPrisma(client), config, silentLogger),
        );

        /** Unexpired rows this run acquired, with the handle of the latest renew. */
        const live = new Map<string, LeaseHandle>();
        /** Rows seeded as already expired in database time, still in the table. */
        const expired = new Map<string, LeaseHandle>();
        /** Handles whose row is gone (released or reclaimed): former owners. */
        const former: LeaseHandle[] = [];

        for (const kind of expiredKinds) {
          const handle = await seedExpired(kind);
          expired.set(handle.id, handle);
        }

        for (const ops of rounds) {
          const pool = [...live.values(), ...expired.values(), ...former];
          const claimed = new Set<string>();
          const contestedKinds = new Set<LeaseKind>();
          for (const op of ops) {
            if (op.op === 'acquire') contestedKinds.add(op.kind);
            if (op.op === 'reclaim') {
              for (const kind of op.kind === undefined ? LEASE_KINDS : [op.kind]) {
                contestedKinds.add(kind);
              }
            }
          }

          const plans: Plan[] = [];
          for (const op of ops) {
            if (op.op === 'acquire' || op.op === 'reclaim' || op.op === 'observe') {
              plans.push(op);
              continue;
            }
            if (pool.length === 0) continue;
            const target = pool[op.pick % pool.length]!;
            let who = op.who;
            // One owner operation per lease and round, so the owner's result is exact.
            if (who === 'owner' && claimed.has(target.id)) who = 'forged';
            if (who === 'swapped' && pool.length < 2) who = 'forged';
            if (who !== 'owner') {
              const others = pool.filter((h) => h.id !== target.id);
              const ownerToken =
                who === 'forged' ? newOwnerToken() : others[op.pick % others.length]!.ownerToken;
              const handle = { ...target, ownerToken };
              plans.push({
                op: op.op === 'renew' ? 'renewFails' : 'releaseFails',
                proc: op.proc,
                handle,
              });
              continue;
            }
            claimed.add(target.id);
            if (live.has(target.id)) {
              plans.push({
                op: op.op === 'renew' ? 'renewLive' : 'releaseLive',
                proc: op.proc,
                handle: target,
              });
            } else if (expired.has(target.id) && op.op === 'release') {
              plans.push({
                op: 'releaseExpired',
                proc: op.proc,
                handle: target,
                contested: contestedKinds.has(target.kind),
              });
            } else {
              // An expired owner never renews; a former owner never renews or releases.
              plans.push({
                op: op.op === 'renew' ? 'renewFails' : 'releaseFails',
                proc: op.proc,
                handle: target,
              });
            }
          }

          const liveBefore = (kind: LeaseKind): number =>
            [...live.values()].filter((h) => h.kind === kind).length;
          const before = { EXAMINATION: liveBefore('EXAMINATION'), JOB: liveBefore('JOB') };

          // All operations of the round start together, spread over the three processes.
          const results = await Promise.all(
            plans.map(async (plan) => {
              const service = services[plan.proc]!;
              switch (plan.op) {
                case 'acquire':
                  return service.acquire(plan.kind);
                case 'renewLive':
                case 'renewFails':
                  return service.renew(plan.handle);
                case 'releaseLive':
                case 'releaseFails':
                case 'releaseExpired':
                  return service.release(plan.handle);
                case 'reclaim':
                  return service.reclaimExpired(plan.kind);
                case 'observe': {
                  const rows = await clients[plan.proc]!.$queryRaw<
                    { kind: LeaseKind; n: number }[]
                  >`SELECT kind::text AS kind, count(*)::int AS n FROM lease
                    WHERE expires_at > now() GROUP BY kind`;
                  return rows;
                }
              }
            }),
          );

          const granted = { EXAMINATION: 0, JOB: 0 };
          const attempted = { EXAMINATION: 0, JOB: 0 };
          const freed = { EXAMINATION: 0, JOB: 0 };
          let reclaimedCount = 0;
          plans.forEach((plan, index) => {
            const result = results[index];
            switch (plan.op) {
              case 'acquire': {
                attempted[plan.kind] += 1;
                const lease = result as LeaseHandle | null;
                if (lease !== null) {
                  granted[plan.kind] += 1;
                  expect(lease.kind).toBe(plan.kind);
                  expect(lease.ownerToken).toMatch(/^[0-9a-f]{32}$/);
                  live.set(lease.id, lease);
                }
                break;
              }
              case 'renewLive': {
                const renewed = result as LeaseHandle | null;
                expect(renewed).not.toBeNull();
                expect(renewed!.expiresAt.getTime()).toBeGreaterThanOrEqual(
                  plan.handle.expiresAt.getTime(),
                );
                live.set(plan.handle.id, renewed!);
                break;
              }
              case 'releaseLive':
                expect(result).toBe(true);
                freed[plan.handle.kind] += 1;
                live.delete(plan.handle.id);
                former.push(plan.handle);
                break;
              case 'renewFails':
                expect(result).toBeNull();
                break;
              case 'releaseFails':
                expect(result).toBe(false);
                break;
              case 'releaseExpired':
                // Uncontested, the owner deletes its expired row; a concurrent reclaim may win.
                if (!plan.contested) expect(result).toBe(true);
                if (result === true) {
                  expired.delete(plan.handle.id);
                  former.push(plan.handle);
                }
                break;
              case 'reclaim':
                reclaimedCount += result as number;
                break;
              case 'observe':
                for (const row of result as { kind: LeaseKind; n: number }[]) {
                  expect(row.n).toBeLessThanOrEqual(limits[row.kind]);
                }
                break;
            }
          });

          for (const kind of LEASE_KINDS) {
            const free = limits[kind] - before[kind];
            // Every acquire up to the free slots succeeds; no grant beyond the free slots
            // plus the slots owners released concurrently.
            expect(granted[kind]).toBeGreaterThanOrEqual(Math.min(attempted[kind], free));
            expect(granted[kind]).toBeLessThanOrEqual(
              Math.min(attempted[kind], free + freed[kind]),
            );
          }

          // Lazy (acquire) and explicit reclaim remove every expired row of a contested kind.
          const expiredContested = [...expired.values()].filter((h) => contestedKinds.has(h.kind));
          expect(reclaimedCount).toBeLessThanOrEqual(expiredContested.length);
          for (const handle of expiredContested) {
            expired.delete(handle.id);
            former.push(handle);
          }

          // The table equals the model: owners, expiries and the per-kind counts.
          const rows = await readRows();
          const ids = new Set(rows.map((row) => row.id));
          expect(ids).toEqual(new Set([...live.keys(), ...expired.keys()]));
          for (const row of rows) {
            const handle = live.get(row.id) ?? expired.get(row.id)!;
            expect(row.owner_token).toBe(handle.ownerToken);
            expect(row.expires_at.getTime()).toBe(handle.expiresAt.getTime());
            expect(row.live).toBe(live.has(row.id));
          }
          for (const kind of LEASE_KINDS) {
            const unexpired = rows.filter((row) => row.kind === kind && row.live).length;
            expect(unexpired).toBeLessThanOrEqual(limits[kind]);
          }
        }
      }),
      // Each run races up to 8 transactions over three connection pools against the
      // database; 50 runs keep the file well under 90 s.
      { numRuns: 50 },
    );
  }, 180_000);
});
