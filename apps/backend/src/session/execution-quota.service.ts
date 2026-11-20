// Per-Session execution quota (task 3.6; design 3.11, 3.13, 4.1 rows 3, 8, 10, 16; Req 11.4,
// 11.5, 11.6, 25.1, 38.11).
//
// - The counter lives on the `session` row (`exec_window_start`, `exec_count`), so it
//   survives restarts (Req 11.6). The window is 24 h and EXECUTIONS_PER_SESSION_DAY wide.
// - Every window decision uses database time (`now()`): a window whose start plus 24 h is
//   not later than `now()` has ended, and the next reservation opens a new one at `now()`.
// - Reserve is one conditional UPDATE. Postgres evaluates every SET expression against the
//   old row, and a concurrent UPDATE of the same row waits for the row lock and then
//   re-checks the WHERE clause on the new version, so concurrent reservations never take
//   more than the limit. Zero rows means the quota is used up (429).
// - A caller reserves the most it can execute (an Examination 1 + the maximum TestCase
//   count, a continue the maximum TestCase count, Verify Cure 2), records each execution it
//   starts, and settles in `finally`: the unused part is refunded. The refund only applies
//   while the same window is open, so a reservation never reduces a later window.
// - Reserve and refund are writes and are not retried (tech rules). A failed refund is
//   logged and leaves the counter higher than the usage, never lower.
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { ROOT_LOGGER } from '../logging/logging.module';
import { PrismaService } from '../prisma/prisma.service';

/** Width of the per-Session execution window (24 h, Appendix D). */
export const QUOTA_WINDOW_SECONDS = 86_400;

/** Raised when a caller records more executions than it reserved (a programming error). */
export class QuotaOverrunError extends Error {
  constructor() {
    super('more executions than reserved');
    this.name = 'QuotaOverrunError';
  }
}

/** Executions reserved for one request; tracks how many were started. */
export class ExecutionReservation {
  private started = 0;
  private settled = false;

  constructor(
    readonly sessionId: string,
    readonly amount: number,
    /** Start of the window the reservation was taken from (database time). */
    readonly windowStart: Date,
  ) {}

  /** Call right before each execution. Throws when the reservation is exhausted. */
  recordExecution(): void {
    if (this.started >= this.amount) throw new QuotaOverrunError();
    this.started += 1;
  }

  /**
   * Treats every execution of this request as not counted (an Examination withdrawn after
   * a job-slot rejection leaves no row and no result, Req 38.4), so all of it is refunded.
   */
  discardUsage(): void {
    this.started = 0;
  }

  get used(): number {
    return this.started;
  }

  get unused(): number {
    return this.amount - this.started;
  }

  /** True once; later calls return false (settle is idempotent). */
  markSettled(): boolean {
    if (this.settled) return false;
    this.settled = true;
    return true;
  }
}

/** Quota state of a Session, read with database time. */
export interface QuotaState {
  readonly used: number;
  readonly resetsAt: Date;
  readonly secondsUntilReset: number;
}

@Injectable()
export class ExecutionQuotaService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  get limit(): number {
    return this.config.EXECUTIONS_PER_SESSION_DAY;
  }

  /**
   * Reserves `amount` executions in the current window, or throws 429 RATE_LIMITED
   * (`session_execution_quota`) with the remaining count, the reset time and Retry-After.
   */
  async reserve(sessionId: string, amount: number): Promise<ExecutionReservation> {
    const rows = await this.prisma.$queryRaw<{ exec_window_start: Date }[]>`
      UPDATE session SET
        exec_count = CASE
          WHEN exec_window_start + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision) > now()
          THEN exec_count + ${amount}::int ELSE ${amount}::int END,
        exec_window_start = CASE
          WHEN exec_window_start + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision) > now()
          THEN exec_window_start ELSE now() END
      WHERE id = ${sessionId}::uuid AND expires_at > now()
        AND (CASE
          WHEN exec_window_start + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision) > now()
          THEN exec_count ELSE 0 END) + ${amount}::int <= ${this.limit}::int
      RETURNING exec_window_start`;
    const row = rows[0];
    if (row !== undefined)
      return new ExecutionReservation(sessionId, amount, row.exec_window_start);
    throw await this.exhausted(sessionId);
  }

  /** Refunds the unused part of `reservation`. Never throws; call it in `finally`. */
  async settle(reservation: ExecutionReservation): Promise<void> {
    if (!reservation.markSettled()) return;
    const refund = reservation.unused;
    if (refund <= 0) return;
    try {
      await this.prisma.$executeRaw`
        UPDATE session SET exec_count = GREATEST(0, exec_count - ${refund}::int)
        WHERE id = ${reservation.sessionId}::uuid
          AND exec_window_start = ${reservation.windowStart}::timestamptz`;
    } catch (error) {
      this.logger.warn(
        { refund, errorName: error instanceof Error ? error.name : typeof error },
        'execution quota refund failed; the counter stays higher than the usage',
      );
    }
  }

  /** Current window state of an active Session, or null when it expired. */
  async state(sessionId: string): Promise<QuotaState | null> {
    const rows = await this.prisma.$queryRaw<
      { used: number; resets_at: Date; seconds_until_reset: number }[]
    >`
      WITH w AS (
        SELECT exec_count, exec_window_start,
          exec_window_start + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision) > now() AS open
        FROM session WHERE id = ${sessionId}::uuid AND expires_at > now()
      ), r AS (
        SELECT CASE WHEN open THEN exec_count ELSE 0 END AS used,
          CASE WHEN open
            THEN exec_window_start + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision)
            ELSE now() + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision) END AS resets_at
        FROM w
      )
      SELECT used, resets_at,
        GREATEST(1, ceil(extract(epoch FROM resets_at - now())))::int AS seconds_until_reset
      FROM r`;
    const row = rows[0];
    if (row === undefined) return null;
    return {
      used: row.used,
      resetsAt: row.resets_at,
      secondsUntilReset: row.seconds_until_reset,
    };
  }

  private async exhausted(sessionId: string): Promise<ApiException> {
    const state = await this.state(sessionId);
    if (state === null) return ApiException.of('SESSION_EXPIRED', M.SESSION_EXPIRED);
    return ApiException.of('RATE_LIMITED', M.SESSION_EXECUTION_QUOTA, {
      limit: {
        scope: 'session',
        name: 'session_execution_quota',
        store: 'database',
        limit: this.limit,
        windowSeconds: QUOTA_WINDOW_SECONDS,
        remaining: Math.max(0, this.limit - state.used),
        resetsAt: state.resetsAt.toISOString(),
      },
      retryAfterSeconds: state.secondsUntilReset,
    });
  }
}
