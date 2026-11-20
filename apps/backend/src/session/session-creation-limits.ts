// Session creation limits (task 3.7; design 3.4 step 2, 3.13, 11; Req 2.11, 25.3, 25.9,
// 38.3, 38.11, 38.19, 38.21, 38.25).
//
// SessionService.createOrResume calls `check(tx)` inside the create transaction, after
// the global advisory lock (`pg_advisory_xact_lock`) and the resume lookup, and before the
// INSERT. So resume is never limited, and the counts are race free: every creation
// serializes on the lock, and the count runs after all earlier creations committed.
//
// Checks, in this order, all by database time and database state (they survive restarts):
//   1. Creation budget: Sessions with `created_at > now() - 60 s` must be fewer than
//      SESSION_CREATE_PER_MINUTE, else 429 RATE_LIMITED `session_creation_rate`.
//      Retry-After is the time until enough counted creations leave the window (min 1 s).
//   2. Active cap: Sessions with `expires_at > now()` must be fewer than
//      MAX_ACTIVE_SESSIONS, else 503 CAPACITY `active_sessions`.
//   3. Storage guard: `pg_database_size(current_database())` must not exceed
//      DB_SIZE_GUARD_MB, else 503 CAPACITY `storage`.
// The 503s use Retry-After RETRY_AFTER_SECONDS. The checks only read (Req 38.24).
import { Inject, Injectable } from '@nestjs/common';
import type { LimitInfo } from '@sanitarium/contracts';
import type { Logger } from 'pino';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import type { Prisma } from '../generated/prisma/client';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { ROOT_LOGGER } from '../logging/logging.module';

export const SESSION_CREATION_LIMITS = Symbol.for('sanitarium.SessionCreationLimits');

/** Width of the Session creation window (Req 38.21: the last 60 seconds of database time). */
export const SESSION_CREATION_WINDOW_SECONDS = 60;

const BYTES_PER_MB = 1024 * 1024;

export interface SessionCreationLimits {
  /** Throws ApiException when a new Session must not be created. Never writes. */
  check(tx: Prisma.TransactionClient): Promise<void>;
}

interface LimitCounts {
  readonly recent: number;
  readonly active: number;
  readonly dbBytes: number;
}

@Injectable()
export class DatabaseSessionCreationLimits implements SessionCreationLimits {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  async check(tx: Prisma.TransactionClient): Promise<void> {
    const counts = await this.counts(tx);

    const rateLimit = this.config.SESSION_CREATE_PER_MINUTE;
    if (counts.recent >= rateLimit) {
      throw this.reject('RATE_LIMITED', M.SESSION_CREATION_RATE, {
        limit: this.limitInfo('session_creation_rate', rateLimit, SESSION_CREATION_WINDOW_SECONDS),
        retryAfterSeconds: await this.secondsUntilBudget(tx, counts.recent - rateLimit),
      });
    }

    const activeLimit = this.config.MAX_ACTIVE_SESSIONS;
    if (counts.active >= activeLimit) {
      throw this.reject('CAPACITY', M.CAPACITY_SESSIONS, {
        limit: this.limitInfo('active_sessions', activeLimit, 0),
        retryAfterSeconds: this.config.RETRY_AFTER_SECONDS,
      });
    }

    const guardMb = this.config.DB_SIZE_GUARD_MB;
    if (counts.dbBytes > guardMb * BYTES_PER_MB) {
      throw this.reject('CAPACITY', M.CAPACITY_STORAGE, {
        // `limit` is in MB for this limit.
        limit: this.limitInfo('storage', guardMb, 0),
        retryAfterSeconds: this.config.RETRY_AFTER_SECONDS,
      });
    }
  }

  private async counts(tx: Prisma.TransactionClient): Promise<LimitCounts> {
    const rows = await tx.$queryRaw<{ recent: number; active: number; db_bytes: number }[]>`
      SELECT
        (SELECT count(*) FROM session
          WHERE created_at > now() - make_interval(secs => ${SESSION_CREATION_WINDOW_SECONDS}::double precision))::int AS recent,
        (SELECT count(*) FROM session WHERE expires_at > now())::int AS active,
        pg_database_size(current_database())::float8 AS db_bytes`;
    const row = rows[0];
    if (row === undefined) throw new Error('session limit counts returned no row');
    return { recent: row.recent, active: row.active, dbBytes: row.db_bytes };
  }

  /**
   * Seconds until the count of the window drops below the limit: the creation at 0-based
   * position `excess` (oldest first) must leave the window. At least 1.
   */
  private async secondsUntilBudget(tx: Prisma.TransactionClient, excess: number): Promise<number> {
    const rows = await tx.$queryRaw<{ seconds: number }[]>`
      SELECT GREATEST(1, ceil(extract(epoch FROM
          created_at + make_interval(secs => ${SESSION_CREATION_WINDOW_SECONDS}::double precision) - now())))::int AS seconds
      FROM session
      WHERE created_at > now() - make_interval(secs => ${SESSION_CREATION_WINDOW_SECONDS}::double precision)
      ORDER BY created_at ASC, id ASC
      OFFSET ${Math.max(0, excess)}::int LIMIT 1`;
    return rows[0]?.seconds ?? SESSION_CREATION_WINDOW_SECONDS;
  }

  private limitInfo(name: LimitInfo['name'], limit: number, windowSeconds: number): LimitInfo {
    return { scope: 'global', name, store: 'database', limit, windowSeconds };
  }

  private reject(
    code: 'RATE_LIMITED' | 'CAPACITY',
    message: string,
    extra: { limit: LimitInfo; retryAfterSeconds: number },
  ): ApiException {
    this.logger.info(
      { limit: extra.limit.name, store: extra.limit.store },
      'limiter.reject session.create',
    );
    return ApiException.of(code, message, extra);
  }
}
