// GeminiBudget: database-backed Gemini per-minute and per-day counters (task 3.8; design
// 3.7.5, 3.13; Req 9.6, 38.5, 38.6, 38.19, 38.20, 38.24).
//
// - One row per Pacific-time day in `gemini_quota`. The day key is the America/Los_Angeles
//   date of database `now()`; the minute key is the UTC minute of `now()`, kept in the same
//   row (a fixed window, so up to twice the per-minute cap can pass across a minute
//   boundary; a provider 429 then becomes a RATE_LIMIT fallback, design 3.7.5).
// - `tryConsume()` is one conditional upsert. A new day inserts with both counts at 1
//   (always admitted, since both caps are validated >= 1 at startup). An existing day row
//   is updated only while the day count is below GEMINI_MAX_PER_DAY and, within the same
//   minute, the minute count is below GEMINI_MAX_PER_MINUTE. A concurrent upsert of the
//   same day row waits for the row lock and re-checks the condition on the new version, so
//   concurrent calls never admit more than the caps. Zero rows means a cap was reached.
// - The count is consumed before the provider call and never refunded (a failed call still
//   spent provider quota). There is deliberately no refund method.
// - A cap reached is a result value `{ admitted: false, reason: 'RATE_LIMIT' }`, never a
//   throw and never an HTTP error; the caller (Phase 4) answers with the fallback and makes
//   no provider call. A database error propagates; the caller treats it like any other
//   Gemini failure (fallback). The upsert is a write, so it is not retried (tech rules).
// - State lives only in the database, so a restarted process (a fresh instance) reads the
//   same row (Req 38.20).
import { Inject, Injectable, Module } from '@nestjs/common';
import type { Logger } from 'pino';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { ROOT_LOGGER } from '../logging/logging.module';
import { PrismaService } from '../prisma/prisma.service';

/** Time zone of the Gemini daily reset (assumed midnight Pacific, unverified, gate V-4). */
export const GEMINI_DAY_TIME_ZONE = 'America/Los_Angeles';

export interface GeminiAdmitted {
  readonly admitted: true;
  /** `YYYY-MM-DD`, Pacific date of database `now()`. */
  readonly dayKey: string;
  /** `YYYY-MM-DDTHH:MI`, UTC minute of database `now()`. */
  readonly minuteKey: string;
  /** Counts after this admission. */
  readonly dayCount: number;
  readonly minuteCount: number;
}

export interface GeminiRejected {
  readonly admitted: false;
  /** Fallback reason category (Req 9.8). */
  readonly reason: 'RATE_LIMIT';
}

export type GeminiAdmission = GeminiAdmitted | GeminiRejected;

export const GEMINI_RATE_LIMITED: GeminiRejected = Object.freeze({
  admitted: false,
  reason: 'RATE_LIMIT',
});

export interface GeminiQuotaRow {
  readonly day_key: string;
  readonly minute_key: string;
  readonly day_count: number;
  readonly minute_count: number;
}

/** Maps the RETURNING rows of the upsert to an admission: zero rows means RATE_LIMIT. */
export function admissionFromRows(rows: readonly GeminiQuotaRow[]): GeminiAdmission {
  const row = rows[0];
  if (row === undefined) return GEMINI_RATE_LIMITED;
  return {
    admitted: true,
    dayKey: row.day_key,
    minuteKey: row.minute_key,
    dayCount: row.day_count,
    minuteCount: row.minute_count,
  };
}

@Injectable()
export class GeminiBudget {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  get perMinute(): number {
    return this.config.GEMINI_MAX_PER_MINUTE;
  }

  get perDay(): number {
    return this.config.GEMINI_MAX_PER_DAY;
  }

  /**
   * Consumes one Gemini call from the per-minute and per-day budgets, or returns
   * `{ admitted: false, reason: 'RATE_LIMIT' }` when either cap is reached. Call it right
   * before the provider call; the count is never refunded.
   */
  async tryConsume(): Promise<GeminiAdmission> {
    const rows = await this.prisma.$queryRaw<GeminiQuotaRow[]>`
      WITH t AS (
        SELECT to_char(now() AT TIME ZONE ${GEMINI_DAY_TIME_ZONE}, 'YYYY-MM-DD') AS d,
               to_char(date_trunc('minute', now() AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI') AS m
      )
      INSERT INTO gemini_quota (day_key, day_count, minute_key, minute_count, updated_at)
      SELECT d, 1, m, 1, now() FROM t
      ON CONFLICT (day_key) DO UPDATE SET
        day_count    = gemini_quota.day_count + 1,
        minute_count = CASE WHEN gemini_quota.minute_key = EXCLUDED.minute_key
                       THEN gemini_quota.minute_count + 1 ELSE 1 END,
        minute_key   = EXCLUDED.minute_key,
        updated_at   = now()
      WHERE gemini_quota.day_count < ${this.perDay}::int
        AND (gemini_quota.minute_key <> EXCLUDED.minute_key
             OR gemini_quota.minute_count < ${this.perMinute}::int)
      RETURNING day_key, minute_key, day_count, minute_count`;
    const admission = admissionFromRows(rows);
    if (!admission.admitted) {
      this.logger.info({ limit: 'gemini_budget', store: 'database' }, 'limiter.reject gemini');
    }
    return admission;
  }
}

/** Provides GeminiBudget. Imported by AppModule; the Gemini gateway (Phase 4) uses it. */
@Module({
  providers: [GeminiBudget],
  exports: [GeminiBudget],
})
export class GeminiBudgetModule {}
