// AutopsyService (design 3.7.7, 4.1 row 12, 4.2; Req 14.4, 15.2 to 15.7, 15.9, 15.12).
//
// One AutopsyReport per finding (unique `finding_id`). A repeat request returns the stored
// report. A concurrent second request that loses the insert race reads the winner's row.
// Every query is scoped by the Session id, so a finding of another Session is 404, exactly
// like an unknown id. The request holds no Examination or job lease (Req 15.12).
//
// P0 builds the rule-based report only (`deterministicAutopsy`, reason NOT_CONFIGURED).
// Task 4.9 adds the Gemini path in `generate`: Sanitized_Copy prompt, AUTOPSY_MAX_MS
// deadline, "time budget" skip, and this deterministic report as the fallback.
import { Injectable } from '@nestjs/common';
import {
  AutopsyView,
  Confidence,
  ExpectedOutcome,
  type AutopsyReport,
  Severity,
} from '@sanitarium/contracts';

import { SeedRegistry } from '../demo-lab/seed-registry';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { withDbRetry } from '../prisma/db-retry';
import { isUniqueViolation } from '../prisma/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';
import { type AutopsyInput, deterministicAutopsy } from './deterministic-autopsy';
import { autopsyReportData, toAutopsyView } from './finding-view.mapper';

@Injectable()
export class AutopsyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seeds: SeedRegistry,
  ) {}

  /** The stored AutopsyView of the finding, created on the first request. */
  async getOrCreate(sessionId: string, findingId: string): Promise<AutopsyView> {
    const finding = await withDbRetry(() =>
      this.prisma.finding.findFirst({
        where: { id: findingId, sessionId },
        include: {
          autopsyReport: true,
          result: { select: { status: true, flatline: true, stackTrace: true } },
          testCase: { select: { category: true } },
          patient: { select: { seedKey: true } },
        },
      }),
    );
    if (finding === null) throw ApiException.of('NOT_FOUND', M.NOT_FOUND);
    if (finding.failureClass === 'VALID_REJECTION') {
      throw ApiException.of('NOT_APPLICABLE', M.AUTOPSY_NOT_APPLICABLE);
    }
    if (finding.autopsyReport !== null)
      return AutopsyView.parse(toAutopsyView(finding.autopsyReport));
    // P1 external Patients have no seed; they are not reachable in P0.
    if (finding.patient.seedKey === null) {
      throw ApiException.of('NOT_APPLICABLE', M.TREATMENT_NOT_APPLICABLE);
    }
    const seed = this.seeds.get(finding.patient.seedKey);

    const report = this.generate({
      finding: {
        failureClass: finding.failureClass,
        ruleId: finding.ruleId,
        severity: Severity.parse(finding.severity),
        confidence: Confidence.parse(finding.confidence),
        justification: finding.justification,
        expected: ExpectedOutcome.parse(finding.expected),
        actualStatus: finding.result.status,
        deterministicObservation: finding.deterministicObservation,
        isPrimary: finding.isPrimary,
      },
      category: finding.testCase.category,
      flatline: finding.result.flatline,
      stackTrace: finding.result.stackTrace,
      seed,
      sourceContext: seed.sourceContext,
      fallbackReason: 'NOT_CONFIGURED',
    });

    try {
      const row = await this.prisma.autopsyReport.create({
        data: autopsyReportData(sessionId, finding.id, report),
      });
      return AutopsyView.parse(toAutopsyView(row));
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // A concurrent request stored the report first: return that one.
      const stored = await withDbRetry(() =>
        this.prisma.autopsyReport.findFirst({ where: { findingId: finding.id, sessionId } }),
      );
      if (stored === null) throw error;
      return AutopsyView.parse(toAutopsyView(stored));
    }
  }

  /** Seam for task 4.9 (Gemini). P0: the rule-based report only. */
  private generate(input: AutopsyInput): AutopsyReport {
    return deterministicAutopsy(input);
  }
}
