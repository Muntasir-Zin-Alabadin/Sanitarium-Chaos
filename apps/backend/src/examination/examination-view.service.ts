// Examination reads and view assembly (design 4.1 rows 8 to 11; Req 7.2, 7.9, 19.5, 20.1,
// 20.2, 29.6).
//
// Every query is scoped by the Session id: an Examination of another Session is reported as
// missing (404), exactly like an unknown id. Every view is parsed with its strict contracts
// schema before it leaves, so the response matches what the Frontend parses. The parse
// returns a copy, so an own `__proto__` payload key (kept in the database for exact replay)
// is not echoed in responses.
import { Injectable } from '@nestjs/common';
import { ExaminationSummary, ExaminationView } from '@sanitarium/contracts';

import { toExecutionResultView } from '../execution/execution-result.mapper';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ExaminationViewService {
  constructor(private readonly prisma: PrismaService) {}

  /** The ExaminationView of an Examination of this Session, or 404 NOT_FOUND. */
  async view(sessionId: string, examinationId: string): Promise<ExaminationView> {
    const data = await withDbRetry(async () => {
      const exam = await this.prisma.examination.findFirst({
        where: { id: examinationId, sessionId },
      });
      if (exam === null) return null;
      const [treatment, results, testCases, findings] = await Promise.all([
        this.prisma.treatmentState.findFirst({
          where: { patientId: exam.patientId, sessionId },
          select: { resetEpoch: true },
        }),
        this.prisma.executionResult.findMany({ where: { examinationId, sessionId } }),
        this.prisma.testCase.findMany({
          where: { examinationId, sessionId },
          orderBy: { ordinal: 'asc' },
        }),
        this.prisma.finding.findMany({
          where: { examinationId, sessionId },
          include: { autopsyReport: true },
        }),
      ]);
      return { exam, treatment, results, testCases, findings };
    });
    if (data === null) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    const { exam, treatment, results, testCases, findings } = data;
    // "BEFORE RESET" (Req 19.5): created under an older reset epoch than the current one.
    const currentEpoch = treatment?.resetEpoch ?? exam.resetEpoch;

    const ordinalOf = new Map(testCases.map((tc) => [tc.id, tc.ordinal]));
    const byOrdinal = (testCaseId: string | null): number =>
      testCaseId === null ? 0 : (ordinalOf.get(testCaseId) ?? 0);
    const baseline = results.find((r) => r.kind === 'BASELINE');
    const adversarial = results
      .filter((r) => r.kind === 'ADVERSARIAL')
      .sort((a, b) => byOrdinal(a.testCaseId) - byOrdinal(b.testCaseId));
    const sortedFindings = findings
      .slice()
      .sort((a, b) => byOrdinal(a.testCaseId) - byOrdinal(b.testCaseId));

    return ExaminationView.parse({
      id: exam.id,
      patientId: exam.patientId,
      status: exam.status,
      resetEpoch: exam.resetEpoch,
      startedAt: exam.startedAt.toISOString(),
      ...(exam.finishedAt === null ? {} : { finishedAt: exam.finishedAt.toISOString() }),
      ...(exam.abortReason === null ? {} : { abortReason: exam.abortReason }),
      ...(exam.genSource === null
        ? {}
        : {
            generation: {
              source: exam.genSource,
              ...(exam.fallbackReason === null ? {} : { fallbackReason: exam.fallbackReason }),
              discards: Array.isArray(exam.discardLog) ? exam.discardLog : [],
            },
          }),
      plannedCount: exam.plannedCount,
      executedCount: exam.executedCount,
      notExecutedCount: exam.notExecutedCount,
      ...(baseline === undefined ? {} : { baseline: toExecutionResultView(baseline) }),
      testCases: testCases.map((tc) => ({
        id: tc.id,
        ordinal: tc.ordinal,
        name: tc.name,
        category: tc.category,
        payload: tc.payload,
        purpose: tc.purpose,
        securityConcern: tc.securityConcern,
        expectedOutcome: tc.expectedOutcome,
        source: tc.source,
        ...(tc.aiNote === null ? {} : { aiNote: tc.aiNote }),
      })),
      results: adversarial.map(toExecutionResultView),
      findings: sortedFindings.map((f) => ({
        id: f.id,
        examinationId: f.examinationId,
        testCaseId: f.testCaseId,
        resultId: f.resultId,
        failureClass: f.failureClass,
        ruleId: f.ruleId,
        severity: f.severity,
        confidence: f.confidence,
        justification: f.justification,
        expected: f.expected,
        actual: f.actual,
        deterministicObservation: f.deterministicObservation,
        ...(f.aiInterpretation === null ? {} : { aiInterpretation: f.aiInterpretation }),
        isPrimary: f.isPrimary,
        resetEpoch: f.resetEpoch,
        beforeReset: f.resetEpoch < currentEpoch,
        ...(f.autopsyReport === null
          ? {}
          : {
              autopsy: {
                id: f.autopsyReport.id,
                findingId: f.autopsyReport.findingId,
                report: f.autopsyReport.report,
                createdAt: f.autopsyReport.createdAt.toISOString(),
              },
            }),
      })),
    });
  }

  /** Newest first, at most `limit` (1 to 10). 404 when the Patient is not in this Session. */
  async list(sessionId: string, patientId: string, limit: number): Promise<ExaminationSummary[]> {
    const rows = await withDbRetry(async () => {
      const patient = await this.prisma.patient.findFirst({
        where: { id: patientId, sessionId },
        select: { id: true },
      });
      if (patient === null) return null;
      return this.prisma.examination.findMany({
        where: { patientId, sessionId },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        take: limit,
      });
    });
    if (rows === null) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    return rows.map((exam) =>
      ExaminationSummary.parse({
        id: exam.id,
        patientId: exam.patientId,
        status: exam.status,
        resetEpoch: exam.resetEpoch,
        startedAt: exam.startedAt.toISOString(),
        ...(exam.finishedAt === null ? {} : { finishedAt: exam.finishedAt.toISOString() }),
        ...(exam.genSource === null ? {} : { generationSource: exam.genSource }),
        plannedCount: exam.plannedCount,
        executedCount: exam.executedCount,
        notExecutedCount: exam.notExecutedCount,
      }),
    );
  }

  /** Id and status of the Examination with this clientRequestId in this Session, if any. */
  async findByClientRequestId(
    sessionId: string,
    clientRequestId: string,
  ): Promise<{ id: string; status: string } | null> {
    return withDbRetry(() =>
      this.prisma.examination.findFirst({
        where: { sessionId, clientRequestId },
        select: { id: true, status: true },
      }),
    );
  }
}
