// ExaminationOrchestrator (design 3.11, 3.13, 3.5.7; Req 7.1 to 7.5, 7.7, 7.9, 7.12, 7.13,
// 8.1, 11.2, 11.9, 11.10, 14.5, 20.5, 29.6, 38.2, 38.4, 38.10, 38.12, 38.14).
//
// One synchronous request runs the whole Examination: idempotency lookup, orphan
// interruption, EXAMINATION lease, RUNNING insert, Baseline_Test, `matchesExpectedBaseline`,
// test generation (fallback until Phase 4), JOB lease, execution and classification of
// every TestCase, persistence, finalization, lease release.
//
// - Idempotency (Req 7.13): a repeat with the same (Session, clientRequestId) returns the
//   existing Examination, 200 when terminal or 202 while RUNNING (an orphan is interrupted
//   first by the view). The unique constraint on (session_id, client_request_id) settles
//   concurrent first requests.
// - One RUNNING Examination per Patient: the partial unique index
//   `examination_one_running_per_patient` turns a second start into 409
//   EXAMINATION_IN_PROGRESS. Orphans of the Patient are interrupted before, so a RUNNING row
//   left by a restart does not block a new Examination.
// - The RUNNING insert takes the same `treatment_state` row lock (FOR UPDATE) as Apply
//   Treatment and Reset (design 3.8), so a treatment change commits either before the
//   Examination starts or is rejected with 409 while it runs.
// - Leases and timers (task 3.4): the EXAMINATION lease is acquired before the RUNNING row
//   exists and its id is stored on the row (no slot: 503 CAPACITY with Retry-After, nothing
//   written). An ExaminationRun owns the AbortController, the EXAM_MAX_MS deadline, the
//   JOB_MAX_MS sub-deadline and the renewal ticker. The JOB lease is acquired after
//   generation, before the TestCases are persisted; no job slot gives 503 CAPACITY, removes
//   the RUNNING state (START: the row is deleted, CONTINUE: back to BASELINE_FAILED) and
//   releases the Examination lease (Req 38.4). The signal is checked between steps and
//   TestCases, and executor and generator awaits are raced against it. A deadline gives
//   ABORTED_TIMEOUT, a lost lease INTERRUPTED; both are finalized within FINALIZE_GRACE_MS,
//   with the completed results kept and the other TestCases counted as not executed.
//   Leases are released with their owner token in `finally`, and all timers are cleared.
// - Database writes are not raced (an abandoned write could commit after finalization).
//   The baseline result, TestCase persistence and per-TestCase transactions only commit
//   while the Examination is still RUNNING.
// - The handler never listens to the client socket `close` event: a disconnect does not
//   cancel the work (Req 7.12). Every persisted time is database `now()`.
// - Per-Session execution quota (task 3.6, Req 11.4 to 11.6): after the orphan interruption
//   and before the EXAMINATION lease, a start reserves 1 + the maximum TestCase count and a
//   continue the maximum TestCase count (it runs no baseline); 429 RATE_LIMITED when spent.
//   Each executor call is recorded on the reservation, and the unused part is refunded in
//   `finally` (aborted and fallback runs use fewer). A 503 (no Examination or job slot)
//   refunds everything: the withdrawn START also deletes its baseline result.
// - Retention (task 3.10, design 5.4): after a run finishes, the Patient's history is pruned
//   to the newest 10 Examinations (ExaminationRetentionService; never fails the request).
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_LIMITS,
  ExpectedBaseline,
  type ExaminationStatus,
  type ExaminationView,
  type SeedKey,
  type TestCase,
} from '@sanitarium/contracts';
import type { Logger } from 'pino';

import { classify } from '../classification/classifier';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { DemoLabExecutor } from '../demo-lab/demo-lab.executor';
import { SeedRegistry, type Seed } from '../demo-lab/seed-registry';
import { executionResultData } from '../execution/execution-result.mapper';
import type { ExecutionResultDraft, ReadonlyJsonValue } from '../execution/executor.port';
import { truncateUtf8 } from '../execution/truncate';
import type { Prisma } from '../generated/prisma/client';
import { TestGenerator } from '../generation/test-generator';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { LeaseService, leaseLimit, type LeaseKind } from '../lease/lease.service';
import { ROOT_LOGGER } from '../logging/logging.module';
import { TX_OPTIONS } from '../prisma/create-prisma-client';
import { withDbRetry } from '../prisma/db-retry';
import { isUniqueViolation } from '../prisma/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';
import {
  ExecutionQuotaService,
  type ExecutionReservation,
} from '../session/execution-quota.service';
import { matchesExpectedBaseline } from './baseline-match';
import {
  DeadlineError,
  ExaminationRun,
  LeaseLostError,
  RUN_TIMERS,
  type RunTimers,
} from './examination-run';
import { ExaminationRetentionService } from './examination-retention.service';
import { ExaminationViewService } from './examination-view.service';
import { OrphanInterruptionService } from './orphan-interruption.service';
import { exactPayloadStatement, testCaseData } from './test-case.mapper';

export interface ExaminationOutcome {
  /** 200 for a terminal Examination, 202 for a RUNNING one (idempotent repeat). */
  readonly httpStatus: 200 | 202;
  readonly view: ExaminationView;
}

interface PatientForRun {
  readonly id: string;
  readonly seedKey: SeedKey;
  readonly baselinePayload: ReadonlyJsonValue;
  readonly expectedBaseline: ExpectedBaseline;
}

type Phase = 'START' | 'CONTINUE';

/** Executions reserved per phase: baseline plus the TestCase cap, or the TestCase cap. */
export const EXECUTION_RESERVATION: Readonly<Record<Phase, number>> = {
  START: 1 + DEFAULT_LIMITS.testCasesMax,
  CONTINUE: DEFAULT_LIMITS.testCasesMax,
};

/** Recorded abort reasons (`examination.abort_reason`). */
export const ABORT_REASONS = {
  examDeadline: 'time_limit',
  jobDeadline: 'job_time_limit',
  leaseLost: 'lease_lost',
  internal: 'internal_error',
} as const;

/** Stored lengths (design 5.2). */
const JUSTIFICATION_MAX = 300;
const OBSERVATION_MAX = 600;
const BODY_EXCERPT_MAX = 1024;
const DISCARD_LOG_MAX = 20;

/** No job slot was free after generation (Req 38.4). */
class JobSlotUnavailable extends Error {
  constructor() {
    super('no job slot');
    this.name = 'JobSlotUnavailable';
  }
}

/** The Examination left RUNNING while a TestCase was persisted (finalized elsewhere). */
class NoLongerRunning extends Error {
  constructor() {
    super('examination is no longer running');
    this.name = 'NoLongerRunning';
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/** Deterministic observation text (Req 14.4): recorded facts only, no AI text. */
function observation(testCase: TestCase, result: ExecutionResultDraft): string {
  const expected =
    testCase.expectedOutcome.kind === 'REJECT_CLIENT_ERROR'
      ? 'a client error (4xx)'
      : 'no server error (below 500)';
  const fault = result.flatline ? ' A simulated fault (flatline) was recorded.' : '';
  return `The ${testCase.category} test received status ${result.status}; expected ${expected}.${fault}`;
}

@Injectable()
export class ExaminationOrchestrator {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seeds: SeedRegistry,
    private readonly executor: DemoLabExecutor,
    private readonly generator: TestGenerator,
    private readonly views: ExaminationViewService,
    private readonly leases: LeaseService,
    private readonly orphans: OrphanInterruptionService,
    private readonly quota: ExecutionQuotaService,
    private readonly retention: ExaminationRetentionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(RUN_TIMERS) private readonly timers: RunTimers,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  /** `POST /examinations`. */
  async start(
    sessionId: string,
    patientId: string,
    clientRequestId: string,
  ): Promise<ExaminationOutcome> {
    const existing = await this.views.findByClientRequestId(sessionId, clientRequestId);
    if (existing !== null) return this.existingOutcome(sessionId, existing.id);

    const patient = await this.loadPatient(sessionId, patientId);
    await this.orphans.forPatient(sessionId, patient.id);

    const examinationId = randomUUID();
    const reservation = await this.quota.reserve(sessionId, EXECUTION_RESERVATION.START);
    try {
      const run = await this.newRun(examinationId);
      try {
        try {
          await this.insertRunning(sessionId, patient.id, clientRequestId, examinationId, run);
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
          // A concurrent request with the same clientRequestId won the insert: return its row.
          const raced = await this.views.findByClientRequestId(sessionId, clientRequestId);
          if (raced !== null) return await this.existingOutcome(sessionId, raced.id);
          throw ApiException.of('EXAMINATION_IN_PROGRESS', M.EXAMINATION_IN_PROGRESS);
        }
        await this.runPipeline(sessionId, examinationId, patient, 'START', run, reservation);
      } finally {
        await run.dispose();
      }
    } finally {
      await this.quota.settle(reservation);
    }
    await this.retention.prune(sessionId, patient.id, examinationId);
    return { httpStatus: 200, view: await this.views.view(sessionId, examinationId) };
  }

  /** `POST /examinations/:id/continue` after BASELINE_FAILED (Req 7.3). */
  async continue(sessionId: string, examinationId: string): Promise<ExaminationView> {
    const exam = await withDbRetry(() =>
      this.prisma.examination.findFirst({
        where: { id: examinationId, sessionId },
        select: { id: true, status: true, patientId: true },
      }),
    );
    if (exam === null) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    this.assertContinuable(exam.status);

    const patient = await this.loadPatient(sessionId, exam.patientId);
    await this.orphans.forPatient(sessionId, patient.id);

    const reservation = await this.quota.reserve(sessionId, EXECUTION_RESERVATION.CONTINUE);
    try {
      await this.continueReserved(sessionId, examinationId, exam.patientId, patient, reservation);
    } finally {
      await this.quota.settle(reservation);
    }
    await this.retention.prune(sessionId, patient.id, examinationId);
    return this.views.view(sessionId, examinationId);
  }

  private async continueReserved(
    sessionId: string,
    examinationId: string,
    patientId: string,
    patient: PatientForRun,
    reservation: ExecutionReservation,
  ): Promise<void> {
    const run = await this.newRun(examinationId);
    try {
      const leaseId = run.leases[0]?.id ?? null;
      let moved: number;
      try {
        moved = await withDbRetry((attempt) =>
          this.prisma.$transaction(async (tx) => {
            await this.lockTreatment(tx, sessionId, patientId);
            attempt.markWrite();
            const updated = await tx.examination.updateMany({
              where: { id: examinationId, sessionId, status: 'BASELINE_FAILED' },
              data: { status: 'RUNNING', finishedAt: null, leaseId, jobLeaseId: null },
            });
            return updated.count;
          }, TX_OPTIONS),
        );
      } catch (error) {
        // Another Examination of this Patient is RUNNING (partial unique index).
        if (isUniqueViolation(error)) {
          throw ApiException.of('EXAMINATION_IN_PROGRESS', M.EXAMINATION_IN_PROGRESS);
        }
        throw error;
      }
      if (moved === 0) {
        // A concurrent continue moved it first; report its current status.
        const current = await this.prisma.examination.findFirst({
          where: { id: examinationId, sessionId },
          select: { status: true },
        });
        this.assertContinuable(current?.status ?? 'COMPLETED');
        throw ApiException.of('EXAMINATION_IN_PROGRESS', M.EXAMINATION_IN_PROGRESS);
      }
      await this.runPipeline(sessionId, examinationId, patient, 'CONTINUE', run, reservation);
    } finally {
      await run.dispose();
    }
  }

  private assertContinuable(status: ExaminationStatus): void {
    if (status === 'RUNNING') {
      throw ApiException.of('EXAMINATION_IN_PROGRESS', M.EXAMINATION_IN_PROGRESS);
    }
    if (status !== 'BASELINE_FAILED') {
      throw ApiException.of('NOT_BASELINE_FAILED', M.NOT_BASELINE_FAILED);
    }
  }

  private async existingOutcome(
    sessionId: string,
    examinationId: string,
  ): Promise<ExaminationOutcome> {
    const view = await this.views.view(sessionId, examinationId);
    return { httpStatus: view.status === 'RUNNING' ? 202 : 200, view };
  }

  /** 503 CAPACITY with Retry-After and limit metadata (Req 38.2, 38.4, 38.11). */
  private capacity(kind: LeaseKind): ApiException {
    return ApiException.of(
      'CAPACITY',
      kind === 'EXAMINATION' ? M.CAPACITY_EXAMINATION : M.CAPACITY_JOB,
      {
        limit: {
          scope: 'global',
          name: kind === 'EXAMINATION' ? 'examination_slots' : 'active_jobs',
          store: 'database',
          limit: leaseLimit(this.config, kind),
          windowSeconds: 0,
        },
        retryAfterSeconds: this.config.RETRY_AFTER_SECONDS,
      },
    );
  }

  /** Acquires the EXAMINATION lease and arms the run's timers (503 when no slot is free). */
  private async newRun(examinationId: string): Promise<ExaminationRun> {
    const lease = await this.leases.acquire('EXAMINATION', examinationId);
    if (lease === null) throw this.capacity('EXAMINATION');
    return new ExaminationRun(
      {
        leases: this.leases,
        timers: this.timers,
        timings: {
          examMaxMs: this.config.EXAM_MAX_MS,
          jobMaxMs: this.config.JOB_MAX_MS,
          renewIntervalMs: this.config.LEASE_RENEW_INTERVAL_MS,
          renewTimeoutMs: this.config.LEASE_RENEW_TIMEOUT_MS,
          finalizeGraceMs: this.config.FINALIZE_GRACE_MS,
        },
        logger: this.logger,
      },
      lease,
    );
  }

  private async loadPatient(sessionId: string, patientId: string): Promise<PatientForRun> {
    const row = await withDbRetry(() =>
      this.prisma.patient.findFirst({
        where: { id: patientId, sessionId },
        select: { id: true, seedKey: true, baselinePayload: true, expectedBaseline: true },
      }),
    );
    if (row === null) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    if (row.seedKey === null) {
      // P0 has only seeded Demo_Lab Patients (Req 5.1); anything else is a broken invariant.
      throw new Error('patient is not a Demo_Lab Patient');
    }
    return {
      id: row.id,
      seedKey: row.seedKey,
      baselinePayload: row.baselinePayload as ReadonlyJsonValue,
      expectedBaseline: ExpectedBaseline.parse(row.expectedBaseline),
    };
  }

  /** Locks the Patient's treatment_state row (design 3.8); 404 when it is not in the Session. */
  private async lockTreatment(
    tx: Prisma.TransactionClient,
    sessionId: string,
    patientId: string,
  ): Promise<{ version: number; resetEpoch: number }> {
    const rows = await tx.$queryRaw<{ version: number; reset_epoch: number }[]>`
      SELECT version, reset_epoch FROM treatment_state
      WHERE patient_id = ${patientId}::uuid AND session_id = ${sessionId}::uuid
      FOR UPDATE`;
    const row = rows[0];
    if (row === undefined) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    return { version: row.version, resetEpoch: row.reset_epoch };
  }

  private async insertRunning(
    sessionId: string,
    patientId: string,
    clientRequestId: string,
    examinationId: string,
    run: ExaminationRun,
  ): Promise<void> {
    const leaseId = run.leases[0]?.id ?? null;
    await withDbRetry((attempt) =>
      this.prisma.$transaction(async (tx) => {
        const treatment = await this.lockTreatment(tx, sessionId, patientId);
        attempt.markWrite();
        await tx.examination.create({
          data: {
            id: examinationId,
            sessionId,
            patientId,
            clientRequestId,
            status: 'RUNNING',
            resetEpoch: treatment.resetEpoch,
            treatmentVersionAtStart: treatment.version,
            leaseId,
          },
          select: { id: true },
        });
      }, TX_OPTIONS),
    );
  }

  /**
   * Baseline (START only), generation, JOB lease, execution and classification, then
   * finalization. A deadline gives ABORTED_TIMEOUT, a lost lease or an unexpected error
   * INTERRUPTED; the completed results are kept and the Examination view is returned
   * (design 3.11). No job slot is the one failure that leaves as an HTTP error (503).
   */
  private async runPipeline(
    sessionId: string,
    examinationId: string,
    patient: PatientForRun,
    phase: Phase,
    run: ExaminationRun,
    reservation: ExecutionReservation,
  ): Promise<void> {
    const seed = this.seeds.get(patient.seedKey);
    const context = { signal: run.signal };
    const ref = { id: patient.id, seedKey: patient.seedKey };
    try {
      if (phase === 'START') {
        reservation.recordExecution();
        const baseline = await run.race(
          this.executor.execute(
            { sessionId, patient: ref, kind: 'BASELINE', payload: patient.baselinePayload },
            context,
          ),
        );
        await this.prisma.$transaction(async (tx) => {
          // Commit only while RUNNING: the row lock serializes with the orphan interruption,
          // so a process that stalled in the baseline cannot write into an interrupted row.
          const running = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM examination
            WHERE id = ${examinationId}::uuid AND status = 'RUNNING'
            FOR UPDATE`;
          if (running.length === 0) throw new NoLongerRunning();
          await tx.executionResult.create({
            data: executionResultData(baseline, {
              sessionId,
              patientId: patient.id,
              examinationId,
            }),
            select: { id: true },
          });
        }, TX_OPTIONS);
        if (!matchesExpectedBaseline(baseline, patient.expectedBaseline, patient.baselinePayload)) {
          await this.finish(examinationId, 'BASELINE_FAILED', null);
          return;
        }
      }
      run.signal.throwIfAborted();

      // Persist the generator's own objects: an own `__proto__` payload key must survive for
      // exact replay, and a Zod parse copy would drop it (handoff note for 2.16).
      const generation = await run.race(
        this.generator.generate({
          seed,
          examinationId,
          signal: run.signal,
          remainingMs: () => run.remainingMs(),
        }),
      );
      run.signal.throwIfAborted();

      const job = await this.leases.acquire('JOB', examinationId);
      if (job === null) throw new JobSlotUnavailable();
      run.addJobLease(job);

      await this.prisma.$transaction(async (tx) => {
        // Commit only while RUNNING: a process that stalled past its lease must not write
        // into an Examination that was interrupted meanwhile (task 3.16 restart drill).
        const updated = await tx.examination.updateMany({
          where: { id: examinationId, status: 'RUNNING' },
          data: {
            genSource: generation.source,
            fallbackReason: generation.fallbackReason,
            discardLog: generation.discards
              .slice(0, DISCARD_LOG_MAX)
              .map((d) => ({ ordinal: d.ordinal, reason: d.reason })),
            plannedCount: generation.testCases.length,
            jobLeaseId: job.id,
          },
        });
        if (updated.count === 0) throw new NoLongerRunning();
        await tx.testCase.createMany({
          data: generation.testCases.map((tc) => testCaseData(tc, { sessionId, examinationId })),
        });
        await exactPayloadStatement(tx, generation.testCases);
      }, TX_OPTIONS);

      for (const testCase of generation.testCases) {
        run.signal.throwIfAborted();
        reservation.recordExecution();
        await this.executeCase(sessionId, examinationId, patient, seed, testCase, run);
      }
      await this.finish(examinationId, 'COMPLETED', null);
    } catch (error) {
      if (error instanceof JobSlotUnavailable) {
        await this.withdraw(examinationId, phase);
        // Withdrawn without a trace (Req 38.4): the whole reservation is refunded.
        reservation.discardUsage();
        throw this.capacity('JOB');
      }
      await this.abortRun(examinationId, run, error);
    }
  }

  /** Finalizes an aborted or failed run within FINALIZE_GRACE_MS (Req 7.7, 11.10, 38.14). */
  private async abortRun(
    examinationId: string,
    run: ExaminationRun,
    error: unknown,
  ): Promise<void> {
    const cause: unknown = run.signal.aborted ? run.signal.reason : error;
    let status: 'ABORTED_TIMEOUT' | 'INTERRUPTED';
    let reason: string;
    if (cause instanceof DeadlineError) {
      status = 'ABORTED_TIMEOUT';
      reason = cause.scope === 'JOB' ? ABORT_REASONS.jobDeadline : ABORT_REASONS.examDeadline;
    } else if (cause instanceof LeaseLostError) {
      status = 'INTERRUPTED';
      reason = ABORT_REASONS.leaseLost;
    } else {
      status = 'INTERRUPTED';
      reason = ABORT_REASONS.internal;
    }
    this.logger.warn(
      { examinationId, status, reason, err: { name: errorName(cause) } },
      'examination stopped before completion',
    );
    const finalized = await run.withinGrace(this.finish(examinationId, status, reason));
    if (!finalized) {
      // The row may stay RUNNING; once the lease is released, reads mark it INTERRUPTED.
      this.logger.warn({ examinationId }, 'examination finalization did not complete in time');
    }
  }

  /**
   * Leaves no RUNNING row after a job-slot rejection (Req 38.4): a new Examination is
   * deleted with its baseline result, a continued one goes back to BASELINE_FAILED.
   */
  private async withdraw(examinationId: string, phase: Phase): Promise<void> {
    try {
      if (phase === 'START') {
        await this.prisma.$executeRaw`
          DELETE FROM examination WHERE id = ${examinationId}::uuid AND status = 'RUNNING'`;
      } else {
        await this.prisma.$executeRaw`
          UPDATE examination
          SET status = 'BASELINE_FAILED'::examination_status, finished_at = now(),
              lease_id = NULL, job_lease_id = NULL
          WHERE id = ${examinationId}::uuid AND status = 'RUNNING'`;
      }
    } catch (error) {
      // The lease is released next, so a read marks a remaining RUNNING row INTERRUPTED.
      this.logger.warn(
        { examinationId, err: { name: errorName(error) } },
        'examination withdrawal after a job-slot rejection failed',
      );
    }
  }

  private async executeCase(
    sessionId: string,
    examinationId: string,
    patient: PatientForRun,
    seed: Seed,
    testCase: TestCase,
    run: ExaminationRun,
  ): Promise<void> {
    const result = await run.race(
      this.executor.execute(
        {
          sessionId,
          patient: { id: patient.id, seedKey: patient.seedKey },
          kind: 'ADVERSARIAL',
          testCaseId: testCase.id,
          payload: testCase.payload,
        },
        { signal: run.signal },
      ),
    );
    const classified = classify(testCase, result, seed);
    // design 3.5.5: set by the orchestrator from the recorded meta, never by the Classifier.
    const isPrimary = result.meta.matchedVulnerabilityId === seed.primaryVulnerability.id;
    await this.prisma.$transaction(async (tx) => {
      // Commit only while RUNNING; this also serializes with `finish` on the row lock.
      const counted = await tx.examination.updateMany({
        where: { id: examinationId, status: 'RUNNING' },
        data: { executedCount: { increment: 1 } },
      });
      if (counted.count === 0) throw new NoLongerRunning();
      const row = await tx.executionResult.create({
        data: executionResultData(result, {
          sessionId,
          patientId: patient.id,
          examinationId,
          testCaseId: testCase.id,
        }),
        select: { id: true },
      });
      await tx.finding.create({
        data: {
          sessionId,
          patientId: patient.id,
          examinationId,
          testCaseId: testCase.id,
          resultId: row.id,
          failureClass: classified.failureClass,
          ruleId: classified.ruleId,
          severity: classified.severity,
          confidence: classified.confidence,
          justification: truncateUtf8(classified.justification, JUSTIFICATION_MAX).text,
          expected: testCase.expectedOutcome,
          actual: {
            status: result.status,
            bodyExcerpt: truncateUtf8(result.body, BODY_EXCERPT_MAX).text,
          },
          deterministicObservation: truncateUtf8(observation(testCase, result), OBSERVATION_MAX)
            .text,
          aiInterpretation: null,
          isPrimary,
          resetEpoch: result.meta.resetEpoch,
        },
        select: { id: true },
      });
      await tx.testCase.update({
        where: { id: testCase.id },
        data: { executed: true },
        select: { id: true },
      });
    }, TX_OPTIONS);
  }

  /**
   * Terminal status with database time; only a RUNNING row changes. The TestCases that did
   * not run are counted from the stored planned and executed counts (NOT_EXECUTED).
   */
  private async finish(
    examinationId: string,
    status: Exclude<ExaminationStatus, 'RUNNING'>,
    reason: string | null,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE examination
      SET status = ${status}::examination_status, finished_at = now(),
          not_executed_count = GREATEST(0, planned_count - executed_count),
          abort_reason = ${reason}
      WHERE id = ${examinationId}::uuid AND status = 'RUNNING'`;
  }
}
