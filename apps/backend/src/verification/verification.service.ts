// VerificationService: Verify Cure (design 3.8, 4.1 row 16; Req 18.1 to 18.6, 18.9, 18.10,
// 18.12, 37.5).
//
// - A finding outside the Session is 404, exactly like an unknown id.
// - A non-primary finding gives NOT_COVERED: no replay, no attempt row, never PASS (18.12).
// - A primary finding replays the stored Original_Payload exactly as read from the
//   TestCase row (no Zod parse, no sanitized copy, so an own `__proto__` key survives) and
//   the Patient's valid baseline, then evaluates assertions A1 to A6 (`verificationAssertions`)
//   and the pure `overallVerdict`. The attempt row is inserted before its two
//   ExecutionResults in one transaction (FK execution_result.verification_id).
// - The payload is never logged. Other findings are not changed (18.10).
// - Task 3.6 adds the per-Session execution quota (2 executions, 429) in `reserveExecutions`.
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ExpectedBaseline, NotCoveredView, type VerifyCureResponse } from '@sanitarium/contracts';

import { DemoLabExecutor } from '../demo-lab/demo-lab.executor';
import { SeedRegistry } from '../demo-lab/seed-registry';
import { executionResultData } from '../execution/execution-result.mapper';
import type { ReadonlyJsonValue } from '../execution/executor.port';
import type { Prisma } from '../generated/prisma/client';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { TX_OPTIONS } from '../prisma/create-prisma-client';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';
import { VerificationViewService } from './verification-view.service';
import { overallVerdict, verificationAssertions } from './verify-assertions';

export const NOT_COVERED_EXPLANATION =
  'This finding is not the single weakness the treatment resolves. Verify Cure does not replay its payload as a cure check: NOT COVERED BY THIS TREATMENT.';

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seeds: SeedRegistry,
    private readonly executor: DemoLabExecutor,
    private readonly views: VerificationViewService,
  ) {}

  async verify(sessionId: string, findingId: string): Promise<VerifyCureResponse> {
    const finding = await withDbRetry(() =>
      this.prisma.finding.findFirst({
        where: { id: findingId, sessionId },
        select: {
          id: true,
          isPrimary: true,
          resultId: true,
          testCaseId: true,
          testCase: { select: { payload: true } },
          result: { select: { executionMode: true } },
          patient: {
            select: { id: true, seedKey: true, baselinePayload: true, expectedBaseline: true },
          },
        },
      }),
    );
    if (finding === null) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    if (!finding.isPrimary) {
      return NotCoveredView.parse({ result: 'NOT_COVERED', explanation: NOT_COVERED_EXPLANATION });
    }
    const { patient } = finding;
    // P1 external Patients have no seed; they are not reachable in P0.
    if (patient.seedKey === null) {
      throw ApiException.of('NOT_APPLICABLE', M.TREATMENT_NOT_APPLICABLE);
    }
    const seed = this.seeds.get(patient.seedKey);
    await this.reserveExecutions();

    // The stored Original_Payload as read from the row: exact replay (Req 18.1, 6.7, 16.7).
    const payload = finding.testCase.payload as ReadonlyJsonValue;
    const baselinePayload = patient.baselinePayload as ReadonlyJsonValue;
    const ref = { id: patient.id, seedKey: patient.seedKey };
    const context = { signal: new AbortController().signal };
    const replay = await this.executor.execute(
      { sessionId, patient: ref, kind: 'VERIFY_REPLAY', testCaseId: finding.testCaseId, payload },
      context,
    );
    const baseline = await this.executor.execute(
      { sessionId, patient: ref, kind: 'VERIFY_BASELINE', payload: baselinePayload },
      context,
    );

    const assertions = verificationAssertions({
      treated: seed.primaryVulnerability.treated,
      expectedBaseline: ExpectedBaseline.parse(patient.expectedBaseline),
      baselinePayload,
      replay,
      baseline,
    });
    const verdict = overallVerdict(assertions);

    const attemptId = randomUUID();
    const replayId = randomUUID();
    const baselineId = randomUUID();
    const owner = { sessionId, patientId: patient.id, verificationId: attemptId };
    await withDbRetry((attempt) =>
      this.prisma.$transaction(async (tx) => {
        attempt.markWrite();
        // The attempt first: execution_result.verification_id references it.
        await tx.verificationAttempt.create({
          data: {
            id: attemptId,
            sessionId,
            patientId: patient.id,
            findingId: finding.id,
            result: verdict.result,
            assertions: assertions as unknown as Prisma.InputJsonArray,
            beforeResultId: finding.resultId,
            replayResultId: replayId,
            baselineResultId: baselineId,
            executionModes: {
              before: finding.result.executionMode,
              replay: replay.meta.executionMode,
              baseline: baseline.meta.executionMode,
            },
            // Treatment_State active for the attempt, from the replay meta (Req 19.6).
            treatmentState: replay.meta.treatmentState,
            treatmentVersion: replay.meta.treatmentVersion,
            resetEpoch: replay.meta.resetEpoch,
          },
          select: { id: true },
        });
        await tx.executionResult.createMany({
          data: [
            {
              ...executionResultData(replay, { ...owner, testCaseId: finding.testCaseId }),
              id: replayId,
            },
            { ...executionResultData(baseline, owner), id: baselineId },
          ],
        });
      }, TX_OPTIONS),
    );
    return this.views.byId(sessionId, attemptId);
  }

  /** Seam for task 3.6: reserve 2 executions from the per-Session quota (429 when spent). */
  private reserveExecutions(): Promise<void> {
    // P0 before Phase 3: no quota is enforced yet. Task 3.6 adds the Session id parameter.
    return Promise.resolve();
  }
}
