// LeaseService against PostgreSQL 16 (task 3.1; design 3.13; Req 38.10, 38.13, 38.15 to
// 38.17). Expiry follows database time: the short-TTL tests wait until the database says a
// lease has expired, and never mock now().
import { LeaseService, type LeaseHandle } from '../../src/lease/lease.service';
import type { Logger } from 'pino';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp } from '../helpers/testing-module';

/** Startup invariants still hold with a 400 ms TTL (design 3.9). */
const SHORT_TTL_ENV = {
  LEASE_TTL_MS: '400',
  LEASE_RENEW_INTERVAL_MS: '150',
  LEASE_RENEW_TIMEOUT_MS: '100',
  EXAM_MAX_MS: '300',
  JOB_MAX_MS: '300',
  FINALIZE_GRACE_MS: '50',
  GEMINI_TIMEOUT_MS: '100',
  EXEC_RESERVE_MS: '100',
  AUTOPSY_MAX_MS: '150',
} as const;

const silentLogger = { info: () => undefined, warn: () => undefined } as unknown as Logger;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface LeaseRow {
  id: string;
  kind: string;
  owner_token: string;
  ref_id: string | null;
  expires_at: Date;
}

describeWithDatabase('LeaseService (PostgreSQL)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaService => db().prisma as unknown as PrismaService;
  const service = (overrides: Record<string, string> = {}): LeaseService =>
    new LeaseService(prisma(), createTestConfig(overrides), silentLogger);

  const rows = (): Promise<LeaseRow[]> =>
    prisma().$queryRaw<LeaseRow[]>`
      SELECT id::text AS id, kind::text AS kind, owner_token, ref_id::text AS ref_id, expires_at
      FROM lease ORDER BY created_at, id`;

  /** Waits until the database clock has passed the lease's expiry. */
  async function untilExpiredInDatabase(lease: LeaseHandle): Promise<void> {
    for (let i = 0; i < 100; i += 1) {
      const [row] = await prisma().$queryRaw<{ expired: boolean }[]>`
        SELECT expires_at <= now() AS expired FROM lease WHERE id = ${lease.id}::uuid`;
      if (row?.expired !== false) return;
      await sleep(50);
    }
    throw new Error('lease did not expire in database time');
  }

  beforeEach(async () => {
    await prisma().$executeRaw`DELETE FROM lease`;
  });

  it('acquires up to the configured limit per kind, then refuses', async () => {
    const leases = service({ MAX_CONCURRENT_EXAMINATIONS: '2', MAX_ACTIVE_JOBS: '1' });
    const refId = '0b6f1c1e-6f4c-4d55-9a57-2a9e3d1d6a01';

    const a = await leases.acquire('EXAMINATION', refId);
    const b = await leases.acquire('EXAMINATION');
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(await leases.acquire('EXAMINATION')).toBeNull();

    // The job kind has its own limit and lock.
    const job = await leases.acquire('JOB', refId);
    expect(job).not.toBeNull();
    expect(await leases.acquire('JOB')).toBeNull();

    const stored = await rows();
    expect(stored).toHaveLength(3);
    expect(new Set(stored.map((r) => r.owner_token)).size).toBe(3);
    for (const row of stored) expect(row.owner_token).toMatch(/^[0-9a-f]{32}$/);
    expect(stored.find((r) => r.id === a?.id)).toMatchObject({
      kind: 'EXAMINATION',
      ref_id: refId,
    });
    expect(stored.find((r) => r.id === b?.id)?.ref_id).toBeNull();

    // TTL is applied by the database: expires_at - created_at = LEASE_TTL_MS (120 s default).
    const [ttl] = await prisma().$queryRaw<{ ms: number }[]>`
      SELECT (extract(epoch FROM expires_at - created_at) * 1000)::int AS ms
      FROM lease WHERE id = ${a?.id}::uuid`;
    expect(ttl?.ms).toBe(120_000);

    // A released slot can be acquired again.
    expect(await leases.release(a as LeaseHandle)).toBe(true);
    expect(await leases.acquire('EXAMINATION')).not.toBeNull();
  });

  it('renews only for the owner of an unexpired lease', async () => {
    const leases = service();
    const lease = (await leases.acquire('EXAMINATION')) as LeaseHandle;
    await sleep(20);

    const renewed = await leases.renew(lease);
    expect(renewed).not.toBeNull();
    expect(renewed?.expiresAt.getTime()).toBeGreaterThan(lease.expiresAt.getTime());
    expect((await rows())[0]?.expires_at).toEqual(renewed?.expiresAt);

    const before = (await rows())[0]?.expires_at;
    expect(await leases.renew({ ...lease, ownerToken: 'f'.repeat(32) })).toBeNull();
    expect((await rows())[0]?.expires_at).toEqual(before);

    await leases.release(lease);
    expect(await leases.renew(lease)).toBeNull();
    expect(await rows()).toHaveLength(0);
  });

  it('releases only for the owner', async () => {
    const leases = service();
    const lease = (await leases.acquire('JOB')) as LeaseHandle;

    expect(await leases.release({ ...lease, ownerToken: '0'.repeat(32) })).toBe(false);
    expect(await rows()).toHaveLength(1);

    expect(await leases.release(lease)).toBe(true);
    expect(await rows()).toHaveLength(0);
    expect(await leases.release(lease)).toBe(false);
  });

  it('reclaims an expired lease by database time and never resurrects it', async () => {
    const leases = service({ ...SHORT_TTL_ENV, MAX_CONCURRENT_EXAMINATIONS: '1' });
    const old = (await leases.acquire('EXAMINATION')) as LeaseHandle;
    expect(await leases.acquire('EXAMINATION')).toBeNull();

    await untilExpiredInDatabase(old);
    // Expired but not yet deleted: the conditional renew refuses it.
    expect(await leases.renew(old)).toBeNull();

    // The next acquire reclaims the expired row lazily and takes the slot.
    const fresh = await leases.acquire('EXAMINATION');
    expect(fresh).not.toBeNull();
    expect((await rows()).map((r) => r.id)).toEqual([fresh?.id]);

    // The former owner cannot renew or release anything.
    expect(await leases.renew(old)).toBeNull();
    expect(await leases.release(old)).toBe(false);
    expect(await rows()).toHaveLength(1);
  });

  it('reclaimExpired deletes only leases whose expiry is not after database time', async () => {
    const short = service(SHORT_TTL_ENV);
    const long = service();
    const expiring = (await short.acquire('JOB')) as LeaseHandle;
    const live = (await long.acquire('JOB')) as LeaseHandle;
    await untilExpiredInDatabase(expiring);

    expect(await long.reclaimExpired('EXAMINATION')).toBe(0);
    expect(await long.reclaimExpired()).toBe(1);
    expect((await rows()).map((r) => r.id)).toEqual([live.id]);
  });

  it('reclaims expired leases when the app starts, keeping unexpired ones', async () => {
    await prisma().$executeRaw`
      INSERT INTO lease (kind, owner_token, expires_at)
      VALUES ('EXAMINATION'::lease_kind, ${'a'.repeat(32)}, now() - interval '1 second'),
             ('JOB'::lease_kind, ${'b'.repeat(32)}, now() + interval '1 hour')`;

    const app = await createTestApp({ overrides: [{ token: PrismaService, useValue: prisma() }] });
    try {
      await app.app.get(LeaseService).startupReclaim;
      expect((await rows()).map((r) => r.owner_token)).toEqual(['b'.repeat(32)]);
    } finally {
      await app.close();
    }
  });
});
