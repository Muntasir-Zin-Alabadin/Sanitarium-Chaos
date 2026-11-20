// Examination retention (design 5.4; Req 25.5).
//
// After an Examination of a Patient finishes, only the newest
// `DEFAULT_LIMITS.examinationsRetainedPerPatient` (10) Examinations of that Patient are
// kept. Older ones are deleted; ON DELETE CASCADE removes their TestCases,
// ExecutionResults, Findings, AutopsyReports and Verification_Attempts (with the attempts'
// evidence results). The number of deleted Examinations is added to
// `patient.deleted_history_count`, so the Frontend can show aged-out history as deleted.
//
// - A RUNNING Examination is never deleted (status re-checked in the DELETE), and it ranks
//   first, as does the Examination that just finished: a continued BASELINE_FAILED row
//   keeps its old `started_at` and must not be pruned by its own completion.
// - One statement: the DELETE ... RETURNING feeds the counter update, so the count is the
//   number of rows this statement actually deleted (a concurrent prune that deleted a row
//   first is not counted twice).
// - Not retried (it writes). A failure is logged and never fails the Examination request.
import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_LIMITS } from '@sanitarium/contracts';
import type { Logger } from 'pino';

import { ROOT_LOGGER } from '../logging/logging.module';
import { PrismaService } from '../prisma/prisma.service';

export const EXAMINATIONS_RETAINED_PER_PATIENT = DEFAULT_LIMITS.examinationsRetainedPerPatient;

@Injectable()
export class ExaminationRetentionService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  /**
   * Deletes the Patient's oldest terminal Examinations beyond the retained count, keeping
   * `finishedExaminationId`. Returns the number deleted (0 on failure, which is logged).
   */
  async prune(
    sessionId: string,
    patientId: string,
    finishedExaminationId: string,
  ): Promise<number> {
    try {
      const rows = await this.prisma.$queryRaw<{ deleted: number }[]>`
        WITH ranked AS (
          SELECT id, row_number() OVER (
            ORDER BY (status = 'RUNNING' OR id = ${finishedExaminationId}::uuid) DESC,
                     started_at DESC, id DESC
          ) AS rn
          FROM examination
          WHERE session_id = ${sessionId}::uuid AND patient_id = ${patientId}::uuid
        ), deleted AS (
          DELETE FROM examination e USING ranked r
          WHERE e.id = r.id AND r.rn > ${EXAMINATIONS_RETAINED_PER_PATIENT}::int
            AND e.status <> 'RUNNING'
          RETURNING e.id
        )
        UPDATE patient
        SET deleted_history_count = deleted_history_count + (SELECT count(*) FROM deleted)::int
        WHERE id = ${patientId}::uuid AND session_id = ${sessionId}::uuid
        RETURNING (SELECT count(*) FROM deleted)::int AS deleted`;
      const deleted = rows[0]?.deleted ?? 0;
      if (deleted > 0) this.logger.info({ patientId, deleted }, 'examination history pruned');
      return deleted;
    } catch (error) {
      this.logger.warn(
        { patientId, err: { name: error instanceof Error ? error.name : typeof error } },
        'examination retention failed; history is pruned after the next Examination',
      );
      return 0;
    }
  }
}
