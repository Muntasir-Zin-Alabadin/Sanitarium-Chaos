// VerificationView reads (design 4.1 VerificationView, row 13; Req 18.6, 18.11, 19.5, 19.6,
// 37.5).
//
// Every query is scoped by the Session id. A view carries the before evidence (the
// finding's recorded result), the after evidence (replay and baseline), the Execution_Mode
// of each, the stored Treatment_State snapshot and the other findings of the Examination
// that this treatment does not cover. Views are parsed with the strict contracts schema.
import { Injectable } from '@nestjs/common';
import { VerificationView } from '@sanitarium/contracts';

import { toExecutionResultView } from '../execution/execution-result.mapper';
import { toFindingView } from '../findings/finding-view.mapper';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class VerificationViewService {
  constructor(private readonly prisma: PrismaService) {}

  /** All attempts of a finding, oldest first. Empty for an unknown or foreign finding. */
  forFinding(sessionId: string, findingId: string): Promise<VerificationView[]> {
    return this.load(sessionId, { sessionId, findingId });
  }

  /** One attempt by id (scoped by the Session). */
  async byId(sessionId: string, attemptId: string): Promise<VerificationView> {
    const [view] = await this.load(sessionId, { sessionId, id: attemptId });
    if (view === undefined) throw new Error('verification attempt not found after insert');
    return view;
  }

  private async load(
    sessionId: string,
    where: { sessionId: string; findingId?: string; id?: string },
  ): Promise<VerificationView[]> {
    const data = await withDbRetry(async () => {
      const attempts = await this.prisma.verificationAttempt.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { finding: { select: { examinationId: true } } },
      });
      if (attempts.length === 0) return null;
      const first = attempts[0]!;
      const resultIds = attempts.flatMap((a) => [
        a.beforeResultId,
        a.replayResultId,
        a.baselineResultId,
      ]);
      const examinationIds = [...new Set(attempts.map((a) => a.finding.examinationId))];
      const [results, others, treatment] = await Promise.all([
        this.prisma.executionResult.findMany({ where: { sessionId, id: { in: resultIds } } }),
        // Req 18.11: the other findings stay unchanged and are listed as not covered.
        this.prisma.finding.findMany({
          where: {
            sessionId,
            examinationId: { in: examinationIds },
            isPrimary: false,
            failureClass: { not: 'VALID_REJECTION' },
          },
          include: { autopsyReport: true },
          orderBy: { testCase: { ordinal: 'asc' } },
        }),
        this.prisma.treatmentState.findFirst({
          where: { patientId: first.patientId, sessionId },
          select: { resetEpoch: true },
        }),
      ]);
      return { attempts, results, others, currentEpoch: treatment?.resetEpoch ?? 0 };
    });
    if (data === null) return [];

    const byId = new Map(data.results.map((r) => [r.id, toExecutionResultView(r)]));
    const evidence = (id: string): Record<string, unknown> => {
      const result = byId.get(id);
      if (result === undefined) throw new Error('verification evidence row is missing');
      return result;
    };
    return data.attempts.map((a) =>
      VerificationView.parse({
        id: a.id,
        findingId: a.findingId,
        result: a.result,
        assertions: a.assertions,
        before: evidence(a.beforeResultId),
        after: { replay: evidence(a.replayResultId), baseline: evidence(a.baselineResultId) },
        treatmentSnapshot: {
          state: a.treatmentState,
          version: a.treatmentVersion,
          resetEpoch: a.resetEpoch,
        },
        executionModes: a.executionModes,
        notCovered: data.others
          .filter((f) => f.examinationId === a.finding.examinationId && f.id !== a.findingId)
          .map((f) => toFindingView(f, data.currentEpoch)),
        createdAt: a.createdAt.toISOString(),
        beforeReset: a.resetEpoch < data.currentEpoch,
      }),
    );
  }
}
