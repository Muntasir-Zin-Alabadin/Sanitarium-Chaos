// LeaseService: Examination and job slot leases (design 3.13; Req 38.6, 38.10, 38.13,
// 38.15, 38.16, 38.17, 38.24).
//
// A lease is a row in the global `lease` table that says "this process holds one slot of
// this kind until expires_at". Rules (tech and security steering):
// - Every expiry decision uses database time (`now()` in SQL), never the process clock.
// - Acquire serializes per kind on a transaction-scoped advisory lock
//   (`pg_advisory_xact_lock`), lazily reclaims expired rows of that kind, then inserts only
//   while the unexpired count is below the configured limit.
// - The owner token is 128 random bits (32 hex characters). Renew and release require it,
//   so a restarted process (new tokens) never treats another process's lease as its own.
//   It lives only in the lease row and process memory and is never logged.
// - Renew is conditional (same owner and still unexpired), so a reclaimed lease is never
//   resurrected. Release deletes only the owner's row.
// - Retry (connection-class errors) only before the first write. Renew, release and
//   reclaim are single writes and are not retried.
import { randomBytes } from 'node:crypto';
import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Logger } from 'pino';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { ROOT_LOGGER } from '../logging/logging.module';
import { TX_OPTIONS } from '../prisma/create-prisma-client';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';

export const LEASE_KINDS = ['EXAMINATION', 'JOB'] as const;
export type LeaseKind = (typeof LEASE_KINDS)[number];

/** Bytes of randomness in an owner token (128 bits, Req 38.16). */
export const OWNER_TOKEN_BYTES = 16;

/** A held lease. `ownerToken` is a secret of this process: never log it. */
export interface LeaseHandle {
  readonly id: string;
  readonly kind: LeaseKind;
  readonly ownerToken: string;
  /** Expiry in database time, as of the acquire or the last successful renew. */
  readonly expiresAt: Date;
}

/** A fresh owner token: 16 random bytes as 32 lowercase hex characters. */
export function newOwnerToken(): string {
  return randomBytes(OWNER_TOKEN_BYTES).toString('hex');
}

/** Configured slot limit of a kind (MAX_CONCURRENT_EXAMINATIONS, MAX_ACTIVE_JOBS). */
export function leaseLimit(config: AppConfig, kind: LeaseKind): number {
  return kind === 'EXAMINATION' ? config.MAX_CONCURRENT_EXAMINATIONS : config.MAX_ACTIVE_JOBS;
}

/** Key of the per-kind acquire lock (pg_advisory_xact_lock(hashtext(key))). */
export function leaseLockKey(kind: LeaseKind): string {
  return `lease:${kind}`;
}

@Injectable()
export class LeaseService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  private get ttlSeconds(): number {
    return this.config.LEASE_TTL_MS / 1000;
  }

  /**
   * Acquires one slot of `kind` for `refId` (an Examination id, or null). Returns null when
   * all slots are held by unexpired leases (the caller answers 503 CAPACITY).
   */
  async acquire(kind: LeaseKind, refId: string | null = null): Promise<LeaseHandle | null> {
    const ownerToken = newOwnerToken();
    const limit = leaseLimit(this.config, kind);
    const row = await withDbRetry((attempt) =>
      this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${leaseLockKey(kind)}))`;
        attempt.markWrite();
        await tx.$executeRaw`
          DELETE FROM lease WHERE kind = ${kind}::lease_kind AND expires_at <= now()`;
        const inserted = await tx.$queryRaw<{ id: string; expires_at: Date }[]>`
          INSERT INTO lease (id, kind, owner_token, ref_id, expires_at, created_at)
          SELECT gen_random_uuid(), ${kind}::lease_kind, ${ownerToken}, ${refId}::uuid,
                 now() + make_interval(secs => ${this.ttlSeconds}::double precision), now()
          WHERE (SELECT count(*) FROM lease
                 WHERE kind = ${kind}::lease_kind AND expires_at > now()) < ${limit}::int
          RETURNING id::text AS id, expires_at`;
        return inserted[0] ?? null;
      }, TX_OPTIONS),
    );
    if (row === null) return null;
    return { id: row.id, kind, ownerToken, expiresAt: row.expires_at };
  }

  /**
   * Extends the lease to database time plus the TTL. Returns the new handle, or null when
   * the lease is lost (expired, reclaimed, released, or another owner).
   */
  async renew(lease: LeaseHandle): Promise<LeaseHandle | null> {
    const rows = await this.prisma.$queryRaw<{ expires_at: Date }[]>`
      UPDATE lease SET expires_at = now() + make_interval(secs => ${this.ttlSeconds}::double precision)
      WHERE id = ${lease.id}::uuid AND owner_token = ${lease.ownerToken} AND expires_at > now()
      RETURNING expires_at`;
    const row = rows[0];
    return row === undefined ? null : { ...lease, expiresAt: row.expires_at };
  }

  /** Deletes the lease if this owner still holds the row. True when a row was deleted. */
  async release(lease: LeaseHandle): Promise<boolean> {
    const count = await this.prisma.$executeRaw`
      DELETE FROM lease WHERE id = ${lease.id}::uuid AND owner_token = ${lease.ownerToken}`;
    return count > 0;
  }

  /** Deletes every lease (of `kind`, or all kinds) whose expiry is not after database time. */
  async reclaimExpired(kind?: LeaseKind): Promise<number> {
    if (kind === undefined) {
      return this.prisma.$executeRaw`DELETE FROM lease WHERE expires_at <= now()`;
    }
    return this.prisma.$executeRaw`
      DELETE FROM lease WHERE kind = ${kind}::lease_kind AND expires_at <= now()`;
  }

  /**
   * Startup reclaim (Req 38.15). Started in the background so it never blocks or fails
   * startup (Render cold start, database still waking); acquires reclaim lazily anyway.
   * `startupReclaim` settles when it is done (tests await it); it never rejects.
   */
  startupReclaim: Promise<void> = Promise.resolve();

  onApplicationBootstrap(): void {
    this.startupReclaim = this.reclaimAtStartup();
  }

  private async reclaimAtStartup(): Promise<void> {
    try {
      const reclaimed = await this.reclaimExpired();
      if (reclaimed > 0) this.logger.info({ reclaimed }, 'expired leases reclaimed at startup');
    } catch (error) {
      this.logger.warn(
        { errorName: error instanceof Error ? error.name : typeof error },
        'startup lease reclaim failed; acquires reclaim lazily',
      );
    }
  }
}
