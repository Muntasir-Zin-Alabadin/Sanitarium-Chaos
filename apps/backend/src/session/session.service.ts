// Session_Service (design 3.4, 4.2; Req 2.3 to 2.5, 2.10, 3.1 to 3.7, 5.1, 5.5, 5.10, 5.11).
//
// - Only the Session_Token_Hash reaches this service; the raw token never does.
// - Every expiry and activity decision uses database time (`now()` in SQL).
// - Create-Session runs in one short interactive transaction under the global
//   transaction-scoped advisory lock: resume first, then the creation limits seam
//   (task 3.7), then the Session row, the three seeded Patients and one TreatmentState each.
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { SeedRegistry } from '../demo-lab/seed-registry';
import type { Prisma } from '../generated/prisma/client';
import { TX_OPTIONS } from '../prisma/create-prisma-client';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';
import { ROOT_LOGGER } from '../logging/logging.module';
import { CleanupService } from './cleanup.service';
import { QUOTA_WINDOW_SECONDS } from './execution-quota.service';
import { SESSION_CREATION_LIMITS, type SessionCreationLimits } from './session-creation-limits';

/** Key of the global create-Session lock (pg_advisory_xact_lock(hashtext(key))). */
export const SESSION_CREATE_LOCK_KEY = 'sanitarium:session-create';

export interface CreateOrResumeResult {
  readonly sessionId: string;
  readonly created: boolean;
}

/** An active Session as read with database time. */
export interface SessionRecord {
  readonly id: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  /** Executions used in the current quota window (0 once the window has passed). */
  readonly executionsUsed: number;
  readonly windowResetsAt: Date;
}

/** Copies seed data (deeply frozen, readonly) into a plain JSON value for Prisma. */
function toJson(value: unknown): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seeds: SeedRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SESSION_CREATION_LIMITS) private readonly creationLimits: SessionCreationLimits,
    private readonly cleanup: CleanupService,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  /** Id of the unexpired Session with this hash, or null (unknown or expired). Read only. */
  async findActiveSessionId(tokenHash: string): Promise<string | null> {
    const rows = await withDbRetry(
      () => this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id::text AS id FROM session
        WHERE token_hash = ${tokenHash} AND expires_at > now()`,
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Returns the active Session of `tokenHash`, or creates it with its three Demo_Lab
   * Patients (design 3.4). Idempotent: a repeat or concurrent call with the same hash
   * returns the same Session and writes nothing.
   */
  async createOrResume(tokenHash: string): Promise<CreateOrResumeResult> {
    const result = await this.createOrResumeTransaction(tokenHash);
    // Req 4.1: a new Session triggers the opportunistic cleanup, never awaited (design 3.4).
    if (result.created) this.cleanup.maybeRun();
    return result;
  }

  private createOrResumeTransaction(tokenHash: string): Promise<CreateOrResumeResult> {
    return withDbRetry((attempt) =>
      this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${SESSION_CREATE_LOCK_KEY}))`;

        // 1. Resume first, so resume works at capacity and creates zero rows (Req 2.4, 2.5, 2.11).
        const existing = await tx.$queryRaw<{ id: string }[]>`
          SELECT id::text AS id FROM session
          WHERE token_hash = ${tokenHash} AND expires_at > now()`;
        const existingId = existing[0]?.id;
        if (existingId !== undefined) return { sessionId: existingId, created: false };

        // 2. Creation budget (429), active cap and storage guard (503). Never writes.
        await this.creationLimits.check(tx);

        // 3. Writes. Nothing below is retried (tech rules: retry only before writes).
        attempt.markWrite();
        await tx.$executeRaw`
          DELETE FROM session WHERE token_hash = ${tokenHash} AND expires_at <= now()`;
        const inserted = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO session (token_hash, expires_at)
          VALUES (${tokenHash}, now() + make_interval(hours => ${this.config.SESSION_TTL_HOURS}::int))
          RETURNING id::text AS id`;
        const sessionId = inserted[0]?.id;
        if (sessionId === undefined) throw new Error('session insert returned no row');

        await this.seedPatients(tx, sessionId);
        return { sessionId, created: true };
      }, TX_OPTIONS),
    );
  }

  /**
   * Seeds the three Demo_Lab Patients and their initial VULNERABLE TreatmentState (Req 5.1,
   * 5.5, 5.10). ON CONFLICT DO NOTHING (skipDuplicates) is defense in depth behind the lock
   * and the unique keys (session_id, seed_key) and treatment_state.patient_id.
   */
  private async seedPatients(tx: Prisma.TransactionClient, sessionId: string): Promise<void> {
    await tx.patient.createMany({
      data: this.seeds.all().map((seed) => ({
        sessionId,
        seedKey: seed.seedKey,
        seedVersion: seed.seedVersion,
        kind: 'DEMO_LAB',
        label: seed.label,
        method: seed.method,
        route: seed.route,
        framework: seed.framework,
        baselinePayload: toJson(seed.baselinePayload),
        expectedBaseline: toJson(seed.expectedBaseline),
        sourceContext: toJson(seed.sourceContext),
      })),
      skipDuplicates: true,
    });
    const patients = await tx.patient.findMany({ where: { sessionId }, select: { id: true } });
    await tx.treatmentState.createMany({
      data: patients.map((patient) => ({
        patientId: patient.id,
        sessionId,
        state: 'VULNERABLE' as const,
        version: 0,
        resetEpoch: 0,
      })),
      skipDuplicates: true,
    });
  }

  /**
   * The active Session with its execution quota window (24 h, Appendix D), read with
   * database time; null if expired. ExecutionQuotaService owns the quota writes and uses
   * the same window rule, so `SessionView.quota` shows the same counter.
   */
  async readActive(sessionId: string): Promise<SessionRecord | null> {
    const rows = await withDbRetry(
      () => this.prisma.$queryRaw<
        {
          id: string;
          created_at: Date;
          expires_at: Date;
          executions_used: number;
          window_resets_at: Date;
        }[]
      >`
        SELECT id::text AS id, created_at, expires_at,
          CASE WHEN exec_window_start + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision) > now()
               THEN exec_count ELSE 0 END AS executions_used,
          CASE WHEN exec_window_start + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision) > now()
               THEN exec_window_start + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision)
               ELSE now() + make_interval(secs => ${QUOTA_WINDOW_SECONDS}::double precision) END AS window_resets_at
        FROM session
        WHERE id = ${sessionId}::uuid AND expires_at > now()`,
    );
    const row = rows[0];
    if (row === undefined) return null;
    return {
      id: row.id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      executionsUsed: row.executions_used,
      windowResetsAt: row.window_resets_at,
    };
  }

  /**
   * Throttled last-activity update (design 3.4, D-12; Req 3.3, 3.5, 3.6): at most one write
   * per ACTIVITY_THROTTLE_MS per Session, by construction of the WHERE clause. Zero rows is
   * fine. Not retried, because it writes. Called after a meaningful action succeeded
   * (Admission, Examination start and continue, Autopsy, Treatment, Reset, Verify Cure;
   * Req 3.4, 3.5), so a failure is logged and never turns that success into an error.
   * Returns true when the row was written.
   */
  async touch(sessionId: string): Promise<boolean> {
    const throttleSeconds = this.config.ACTIVITY_THROTTLE_MS / 1000;
    try {
      const count = await this.prisma.$executeRaw`
        UPDATE session
        SET last_activity_at = now(),
            expires_at = now() + make_interval(hours => ${this.config.SESSION_TTL_HOURS}::int)
        WHERE id = ${sessionId}::uuid AND expires_at > now()
          AND last_activity_at < now() - make_interval(secs => ${throttleSeconds}::double precision)`;
      return count > 0;
    } catch (error) {
      this.logger.warn(
        { err: { name: error instanceof Error ? error.name : typeof error } },
        'session activity update failed',
      );
      return false;
    }
  }
}
