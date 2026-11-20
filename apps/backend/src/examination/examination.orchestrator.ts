// ExaminationOrchestrator (design 3.11, 3.5.7; Req 7.1 to 7.5, 7.9, 7.12, 7.13, 8.1, 11.2,
// 14.5, 20.5, 29.6).
//
// One synchronous request runs the whole Examination: idempotency lookup, RUNNING insert,
// Baseline_Test, `matchesExpectedBaseline`, test generation (fallback until Phase 4),
// execution and classification of every TestCase, persistence, finalization.
//
// - Idempotency (Req 7.13): a repeat with the same (Session, clientRequestId) returns the
//   existing Examination, 200 when terminal or 202 while RUNNING. The unique constraint on
//   (session_id, client_request_id) settles concurrent first requests.
// - One RUNNING Examination per Patient: the partial unique index
//   `examination_one_running_per_patient` turns a second start into 409
//   EXAMINATION_IN_PROGRESS.
// - The RUNNING insert takes the same `treatment_state` row lock (FOR UPDATE) as Apply
//   Treatment and Reset (design 3.8), so a treatment change commits either before the
//   Examination starts or is rejected with 409 while it runs.
// - The handler never listens to the client socket `close` event: a disconnect does not
//   cancel the work (Req 7.12). Every persisted time is database `now()`.
// - Phase 3 seams (not built here): orphan interruption and lazy reclaim before the insert,
//   the per-Session execution quota, the EXAMINATION and JOB leases with renewal, and the
//   EXAM_MAX_MS / JOB_MAX_MS deadlines. They attach to `startRun` and to the AbortController
//   of `runPipeline`.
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
import { DemoLabExecutor } from '../demo-lab/demo-lab.executor';
import { SeedRegistry, type Seed } from '../demo-lab/seed-registry';
import { executionResultData } from '../execution/execution-result.mapper';
import type { ExecutionResultDraft, ReadonlyJsonValue } from '../execution/executor.port';
import { truncateUtf8 } from '../execution/truncate';
import type { Prisma } from '../generated/prisma/client';
import { TestGenerator } from '../generation/test-generator';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { ROOT_LOGGER } from '../logging/logging.module';
import { TX_OPTIONS } from '../prisma/create-prisma-client';
import { withDbRetry } from '../prisma/db-retry';
import { isUniqueViolation } from '../prisma/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';
import { matchesExpectedBaseline } from './baseline-match';
import { ExaminationViewService } from './examination-view.service';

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

/** Stored lengths (design 5.2). */
const JUSTIFICATION_MAX = 300;
const OBSERVATION_MAX = 600;
const BODY_EXCERPT_MAX = 1024;
const DISCARD_LOG_MAX = 20;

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
    let examinationId: string;
    try {
      examinationId = await this.insertRunning(sessionId, patient.id, clientRequestId);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // A concurrent request with the same clientRequestId won the insert: return its row.
      const raced = await this.views.findByClientRequestId(sessionId, clientRequestId);
      if (raced !== null) return this.existingOutcome(sessionId, raced.id);
      throw ApiException.of('EXAMINATION_IN_PROGRESS', M.EXAMINATION_IN_PROGRESS);
    }

    await this.runPipeline(sessionId, examinationId, patient, 'START');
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
    let moved: number;
    try {
      moved = await withDbRetry((attempt) =>
        this.prisma.$transaction(async (tx) => {
          await this.lockTreatment(tx, sessionId, exam.patientId);
          attempt.markWrite();
          const updated = await tx.examination.updateMany({
            where: { id: examinationId, sessionId, status: 'BASELINE_FAILED' },
            data: { status: 'RUNNING', finishedAt: null },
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

    await this.runPipeline(sessionId, examinationId, patient, 'CONTINUE');
    return this.views.view(sessionId, examinationId);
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

  private insertRunning(
    sessionId: string,
    patientId: string,
    clientRequestId: string,
  ): Promise<string> {
    return withDbRetry((attempt) =>
      this.prisma.$transaction(async (tx) => {
        const treatment = await this.lockTreatment(tx, sessionId, patientId);
        attempt.markWrite();
        const exam = await tx.examination.create({
          data: {
            sessionId,
            patientId,
            clientRequestId,
            status: 'RUNNING',
            resetEpoch: treatment.resetEpoch,
            treatmentVersionAtStart: treatment.version,
          },
          select: { id: true },
        });
        return exam.id;
      }, TX_OPTIONS),
    );
  }

  /**
   * Baseline (START only), generation, execution and classification, then finalization.
   * An unexpected error marks the Examination INTERRUPTED (reason `internal_error`) with the
   * completed results kept, and the INTERRUPTED Examination is returned (design 3.11).
   */
  private async runPipeline(
    sessionId: string,
    examinationId: string,
    patient: PatientForRun,
    phase: Phase,
  ): Promise<void> {
    const seed = this.seeds.get(patient.seedKey);
    // Phase 3 aborts this controller on the EXAM_MAX_MS deadline or a lost lease.
    const controller = new AbortController();
    const context = { signal: controller.signal };
    const ref = { id: patient.id, seedKey: patient.seedKey };
    let planned = 0;
    let executed = 0;
    try {
      if (phase === 'START') {
        const baseline = await this.executor.execute(
          { sessionId, patient: ref, kind: 'BASELINE', payload: patient.baselinePayload },
          context,
        );
        await this.prisma.executionResult.create({
          data: executionResultData(baseline, { sessionId, patientId: patient.id, examinationId }),
          select: { id: true },
        });
        if (!matchesExpectedBaseline(baseline, patient.expectedBaseline, patient.baselinePayload)) {
          await this.finish(examinationId, 'BASELINE_FAILED', 0, null);
          return;
        }
      }

      // Persist the generator's own objects: an own `__proto__` payload key must survive for
      // exact replay, and a Zod parse copy would drop it (handoff note for 2.16).
      const generation = await this.generator.generate({ seed, examinationId });
      planned = generation.testCases.length;
      await this.prisma.$transaction([
        this.prisma.testCase.createMany({
          data: generation.testCases.map((tc) => ({
            id: tc.id,
            sessionId,
            examinationId,
            ordinal: tc.ordinal,
            name: tc.name,
            category: tc.category,
            payload: tc.payload as Prisma.InputJsonObject,
            purpose: tc.purpose,
            securityConcern: tc.securityConcern,
            expectedOutcome: tc.expectedOutcome,
            source: tc.source,
            aiNote: tc.aiNote ?? null,
          })),
        }),
        this.prisma.examination.update({
          where: { id: examinationId },
          data: {
            genSource: generation.source,
            fallbackReason: generation.fallbackReason,
            discardLog: generation.discards
              .slice(0, DISCARD_LOG_MAX)
              .map((d) => ({ ordinal: d.ordinal, reason: d.reason })),
            plannedCount: planned,
          },
          select: { id: true },
        }),
      ]);

      for (const testCase of generation.testCases) {
        controller.signal.throwIfAborted();
        await this.executeCase(sessionId, examinationId, patient, seed, testCase, context);
        executed += 1;
      }
      await this.finish(examinationId, 'COMPLETED', 0, null);
    } catch (error) {
      this.logger.error(
        { examinationId, err: { name: errorName(error) } },
        'examination interrupted by an unexpected error',
      );
      await this.finish(examinationId, 'INTERRUPTED', planned - executed, 'internal_error');
    }
  }

  private async executeCase(
    sessionId: string,
    examinationId: string,
    patient: PatientForRun,
    seed: Seed,
    testCase: TestCase,
    context: { signal: AbortSignal },
  ): Promise<void> {
    const result = await this.executor.execute(
      {
        sessionId,
        patient: { id: patient.id, seedKey: patient.seedKey },
        kind: 'ADVERSARIAL',
        testCaseId: testCase.id,
        payload: testCase.payload,
      },
      context,
    );
    const classified = classify(testCase, result, seed);
    // design 3.5.5: set by the orchestrator from the recorded meta, never by the Classifier.
    const isPrimary = result.meta.matchedVulnerabilityId === seed.primaryVulnerability.id;
    await this.prisma.$transaction(async (tx) => {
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
      await tx.examination.update({
        where: { id: examinationId },
        data: { executedCount: { increment: 1 } },
        select: { id: true },
      });
    }, TX_OPTIONS);
  }

  /** Terminal status with database time; only a RUNNING row changes. */
  private async finish(
    examinationId: string,
    status: Exclude<ExaminationStatus, 'RUNNING'>,
    notExecuted: number,
    reason: string | null,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE examination
      SET status = ${status}::examination_status, finished_at = now(),
          not_executed_count = ${Math.max(0, Math.min(notExecuted, DEFAULT_LIMITS.testCasesMax))},
          abort_reason = ${reason}
      WHERE id = ${examinationId}::uuid AND status = 'RUNNING'`;
  }
}
