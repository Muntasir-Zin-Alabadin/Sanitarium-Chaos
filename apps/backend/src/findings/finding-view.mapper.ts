// Persistence mapping of Findings and AutopsyReports (design 4.1 FindingView, AutopsyView,
// 5.2). The objects returned here are contract-shaped but not parsed: the enclosing view is
// parsed with its strict contracts schema before it leaves the Backend.
import type { AutopsyReport } from '@sanitarium/contracts';

import type { Prisma } from '../generated/prisma/client';

/** The stored columns of one AutopsyReport row. */
export interface AutopsyReportRow {
  readonly id: string;
  readonly findingId: string;
  readonly report: unknown;
  readonly createdAt: Date;
}

/** Row data for `autopsyReport.create` (the report JSON plus its source columns). */
export function autopsyReportData(
  sessionId: string,
  findingId: string,
  report: AutopsyReport,
): Prisma.AutopsyReportUncheckedCreateInput {
  return {
    sessionId,
    findingId,
    source: report.source,
    fallbackReason: report.fallbackReason,
    report: report as unknown as Prisma.InputJsonObject,
  };
}

export function toAutopsyView(row: AutopsyReportRow): Record<string, unknown> {
  return {
    id: row.id,
    findingId: row.findingId,
    report: row.report,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The stored columns of one Finding row, with its optional AutopsyReport. */
export interface FindingRow {
  readonly id: string;
  readonly examinationId: string;
  readonly testCaseId: string;
  readonly resultId: string;
  readonly failureClass: string;
  readonly ruleId: string;
  readonly severity: string;
  readonly confidence: string;
  readonly justification: string;
  readonly expected: unknown;
  readonly actual: unknown;
  readonly deterministicObservation: string;
  readonly aiInterpretation: string | null;
  readonly isPrimary: boolean;
  readonly resetEpoch: number;
  readonly autopsyReport: AutopsyReportRow | null;
}

/**
 * FindingView of a stored row. `currentResetEpoch` is the Patient's current reset epoch:
 * a finding created under an older epoch is "BEFORE RESET" (Req 19.5).
 */
export function toFindingView(row: FindingRow, currentResetEpoch: number): Record<string, unknown> {
  return {
    id: row.id,
    examinationId: row.examinationId,
    testCaseId: row.testCaseId,
    resultId: row.resultId,
    failureClass: row.failureClass,
    ruleId: row.ruleId,
    severity: row.severity,
    confidence: row.confidence,
    justification: row.justification,
    expected: row.expected,
    actual: row.actual,
    deterministicObservation: row.deterministicObservation,
    ...(row.aiInterpretation === null ? {} : { aiInterpretation: row.aiInterpretation }),
    isPrimary: row.isPrimary,
    resetEpoch: row.resetEpoch,
    beforeReset: row.resetEpoch < currentResetEpoch,
    ...(row.autopsyReport === null ? {} : { autopsy: toAutopsyView(row.autopsyReport) }),
  };
}
