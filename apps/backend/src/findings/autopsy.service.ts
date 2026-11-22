// AutopsyService (design 3.7.7, 4.1 row 12, 4.2; Req 14.4, 15.1 to 15.7, 15.9 to 15.12).
//
// One AutopsyReport per finding (unique `finding_id`). A repeat request returns the stored
// report and spends no Gemini call. A concurrent second request that loses the insert race
// reads the winner's row. Every query is scoped by the Session id, so a finding of another
// Session is 404, exactly like an unknown id. The request holds no Examination or job lease
// (Req 15.12).
//
// The report comes from AutopsyGenerator: the Gemini path with the rule-based report as the
// fallback. The request has its own deadline AUTOPSY_MAX_MS, counted from the start of the
// request (a process timer for in-flight work only, from the RunTimers port so tests can
// move the clock). The remaining time decides the "time budget" skip, and the deadline
// signal aborts a call that is still running.
import { Inject, Injectable } from '@nestjs/common';
import {
  type AutopsyReport,
  AutopsyView,
  Confidence,
  ExpectedOutcome,
  FindingActual,
  Severity,
} from '@sanitarium/contracts';

import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { SeedRegistry } from '../demo-lab/seed-registry';
import { RUN_TIMERS, type RunTimers } from '../examination/examination-run';
import type { ReadonlyJsonValue } from '../execution/executor.port';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { withDbRetry } from '../prisma/db-retry';
import { isUniqueViolation } from '../prisma/prisma-errors';
import { PrismaService } from '../prisma/prisma.service';
import { AutopsyGenerator } from './autopsy-generator';
import { autopsyReportData, toAutopsyView } from './finding-view.mapper';

@Injectable()
export class AutopsyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seeds: SeedRegistry,
    private readonly generator: AutopsyGenerator,
    @Inject(APP_CONFIG) private readonly config: Pick<AppConfig, 'AUTOPSY_MAX_MS'>,
    @Inject(RUN_TIMERS) private readonly timers: RunTimers,
  ) {}

  /** The stored AutopsyView of the finding, created on the first request. */
  async getOrCreate(sessionId: string, findingId: string): Promise<AutopsyView> {
    const deadline = this.timers.now() + this.config.AUTOPSY_MAX_MS;
    const finding = await withDbRetry(() =>
      this.prisma.finding.findFirst({
        where: { id: findingId, sessionId },
        include: {
          autopsyReport: true,
          result: { select: { status: true, flatline: true, stackTrace: true } },
          testCase: { select: { category: true, name: true, payload: true } },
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

    const controller = new AbortController();
    const timer = this.timers.setTimeout(
      () => controller.abort(),
      Math.max(0, deadline - this.timers.now()),
    );
    let report: AutopsyReport;
    try {
      report = await this.generator.generate(
        {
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
          patientLabel: seed.label,
          method: seed.method,
          testName: finding.testCase.name,
          payload: finding.testCase.payload as ReadonlyJsonValue,
          actual: FindingActual.parse(finding.actual),
        },
        { signal: controller.signal, remainingMs: () => deadline - this.timers.now() },
      );
    } finally {
      this.timers.clearTimeout(timer);
    }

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
}
