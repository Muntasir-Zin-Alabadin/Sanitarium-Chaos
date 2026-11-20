// Opportunistic cleanup (design 3.4, 5.4; Req 4.1 to 4.7, 20.4).
//
// No scheduled worker: `maybeRun()` is called after a new Session is created and is never
// awaited by the request. A run happens only when it can claim the `maintenance_state`
// row 'cleanup' with a compare-and-set UPDATE (due by database time, no unexpired claim),
// so concurrent callers and instances run it at most once per interval (Req 4.3). The
// claim is a row update, not an advisory lock (Req 4.4).
//
// One run:
// 1. deletes at most CLEANUP_BATCH expired Sessions (`expires_at <= now()`), locked with
//    FOR UPDATE SKIP LOCKED and the predicate re-checked in the DELETE, so a Session whose
//    activity was extended meanwhile is never deleted (Req 4.2, 4.5, 4.7). ON DELETE
//    CASCADE removes every dependent row (Req 20.4);
// 2. deletes leases expired for more than an hour and `gemini_quota` rows of Pacific days
//    older than three days (design 3.4);
// 3. on success sets next_run_at = now() + CLEANUP_INTERVAL_MS and ends the claim; on
//    failure logs it, sets next_run_at = now() + 5 minutes and ends the claim (Req 4.6).
//
// Every time decision is database `now()`. `maybeRun()` never throws and never rejects.
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { Logger } from 'pino';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { ROOT_LOGGER } from '../logging/logging.module';
import { PrismaService } from '../prisma/prisma.service';

/** Key of the cleanup row in `maintenance_state` (seeded by migration 0001_init). */
export const CLEANUP_KEY = 'cleanup';
/** How long a claim blocks other runs if this process dies mid-run (design 3.4). */
export const CLEANUP_CLAIM_SECONDS = 60;
/** Wait before the next attempt after a failed run (Req 4.6). */
export const CLEANUP_FAILURE_BACKOFF_SECONDS = 5 * 60;
/** Expired leases older than this are deleted (acquires reclaim them lazily anyway). */
export const LEASE_RETENTION_SECONDS = 60 * 60;
/** `gemini_quota` rows of Pacific days older than this many days are deleted. */
export const GEMINI_QUOTA_RETENTION_DAYS = 3;

export type CleanupOutcome =
  | { readonly status: 'not_due' }
  | {
      readonly status: 'done';
      readonly sessions: number;
      readonly leases: number;
      readonly geminiRows: number;
    }
  | { readonly status: 'failed' };

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

@Injectable()
export class CleanupService implements OnModuleDestroy {
  private inFlight: Promise<CleanupOutcome> = Promise.resolve({ status: 'not_due' });

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  /** Fire and forget (design 4.2): starts a run if one is due. Never throws. */
  maybeRun(): void {
    const previous = this.inFlight;
    const run = this.runOnce();
    this.inFlight = previous.then(() => run);
  }

  /**
   * Settles when every run started so far is done, with the outcome of the last one
   * (tests, shutdown). Never rejects.
   */
  idle(): Promise<CleanupOutcome> {
    return this.inFlight;
  }

  async onModuleDestroy(): Promise<void> {
    await this.inFlight;
  }

  /** One claim attempt and, when claimed, one bounded run. Never rejects. */
  async runOnce(): Promise<CleanupOutcome> {
    let claimed: boolean;
    try {
      claimed = await this.claim();
    } catch (error) {
      // Nothing was claimed, so there is nothing to release.
      this.logger.warn({ err: { name: errorName(error) } }, 'cleanup claim failed');
      return { status: 'failed' };
    }
    if (!claimed) return { status: 'not_due' };

    try {
      const outcome = await this.work();
      await this.finish(this.config.CLEANUP_INTERVAL_MS / 1000);
      if (outcome.sessions + outcome.leases + outcome.geminiRows > 0) {
        this.logger.info(outcome, 'cleanup run finished');
      }
      return { status: 'done', ...outcome };
    } catch (error) {
      this.logger.warn(
        { err: { name: errorName(error) }, retryInSeconds: CLEANUP_FAILURE_BACKOFF_SECONDS },
        'cleanup run failed',
      );
      try {
        await this.finish(CLEANUP_FAILURE_BACKOFF_SECONDS);
      } catch (releaseError) {
        // The claim expires by database time after CLEANUP_CLAIM_SECONDS.
        this.logger.warn({ err: { name: errorName(releaseError) } }, 'cleanup release failed');
      }
      return { status: 'failed' };
    }
  }

  /** Compare-and-set claim: one row when due and unclaimed, else zero (design 3.4). */
  private async claim(): Promise<boolean> {
    const count = await this.prisma.$executeRaw`
      UPDATE maintenance_state
      SET lease_until = now() + make_interval(secs => ${CLEANUP_CLAIM_SECONDS}::double precision)
      WHERE key = ${CLEANUP_KEY} AND next_run_at <= now() AND lease_until <= now()`;
    return count > 0;
  }

  private async work(): Promise<{ sessions: number; leases: number; geminiRows: number }> {
    const sessions = await this.prisma.$executeRaw`
      WITH doomed AS (
        SELECT id FROM session
        WHERE expires_at <= now()
        ORDER BY expires_at
        LIMIT ${this.config.CLEANUP_BATCH}::int
        FOR UPDATE SKIP LOCKED
      )
      DELETE FROM session s USING doomed
      WHERE s.id = doomed.id AND s.expires_at <= now()`;
    const leases = await this.prisma.$executeRaw`
      DELETE FROM lease
      WHERE expires_at <= now() - make_interval(secs => ${LEASE_RETENTION_SECONDS}::double precision)`;
    const geminiRows = await this.prisma.$executeRaw`
      DELETE FROM gemini_quota
      WHERE day_key < to_char(
        (now() AT TIME ZONE 'America/Los_Angeles')::date - ${GEMINI_QUOTA_RETENTION_DAYS}::int,
        'YYYY-MM-DD')`;
    return { sessions, leases, geminiRows };
  }

  /** Ends the claim and schedules the next run `delaySeconds` after database now. */
  private async finish(delaySeconds: number): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE maintenance_state
      SET next_run_at = now() + make_interval(secs => ${delaySeconds}::double precision),
          lease_until = now()
      WHERE key = ${CLEANUP_KEY}`;
  }
}
