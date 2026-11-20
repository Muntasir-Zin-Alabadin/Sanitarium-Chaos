// Orphan interruption (design 3.13; Req 38.7, 38.15).
//
// An Examination is an orphan when its status is RUNNING but its Examination lease is
// missing or expired by database time: the process that ran it restarted or lost the
// lease. Orphans become INTERRUPTED (reason `lease_expired`) with the TestCases that did
// not run counted as not executed. This runs lazily on `GET /examinations/:id`, before an
// Examination starts, and once at startup (in the background, so a waking database never
// delays startup). Every statement is conditional and uses database `now()`; a RUNNING
// Examination whose lease is still unexpired is never touched.
import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Logger } from 'pino';

import { ROOT_LOGGER } from '../logging/logging.module';
import { PrismaService } from '../prisma/prisma.service';

export const ORPHAN_REASON = 'lease_expired';

@Injectable()
export class OrphanInterruptionService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ROOT_LOGGER) private readonly logger: Logger,
  ) {}

  /** Interrupts this Examination of the Session if it is an orphan. True when it changed. */
  async forExamination(sessionId: string, examinationId: string): Promise<boolean> {
    const count = await this.prisma.$executeRaw`
      UPDATE examination e
      SET status = 'INTERRUPTED'::examination_status, finished_at = now(),
          abort_reason = ${ORPHAN_REASON},
          not_executed_count = GREATEST(0, e.planned_count - e.executed_count)
      WHERE e.id = ${examinationId}::uuid AND e.session_id = ${sessionId}::uuid
        AND e.status = 'RUNNING'
        AND NOT EXISTS (SELECT 1 FROM lease l WHERE l.id = e.lease_id AND l.expires_at > now())`;
    return count > 0;
  }

  /** Interrupts the orphaned Examinations of one Patient of the Session. */
  forPatient(sessionId: string, patientId: string): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE examination e
      SET status = 'INTERRUPTED'::examination_status, finished_at = now(),
          abort_reason = ${ORPHAN_REASON},
          not_executed_count = GREATEST(0, e.planned_count - e.executed_count)
      WHERE e.patient_id = ${patientId}::uuid AND e.session_id = ${sessionId}::uuid
        AND e.status = 'RUNNING'
        AND NOT EXISTS (SELECT 1 FROM lease l WHERE l.id = e.lease_id AND l.expires_at > now())`;
  }

  /** Interrupts every orphaned Examination (startup after a restart). */
  all(): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE examination e
      SET status = 'INTERRUPTED'::examination_status, finished_at = now(),
          abort_reason = ${ORPHAN_REASON},
          not_executed_count = GREATEST(0, e.planned_count - e.executed_count)
      WHERE e.status = 'RUNNING'
        AND NOT EXISTS (SELECT 1 FROM lease l WHERE l.id = e.lease_id AND l.expires_at > now())`;
  }

  /** Settles when the startup pass is done (tests await it); it never rejects. */
  startupInterruption: Promise<void> = Promise.resolve();

  onApplicationBootstrap(): void {
    this.startupInterruption = this.interruptAtStartup();
  }

  private async interruptAtStartup(): Promise<void> {
    try {
      const interrupted = await this.all();
      if (interrupted > 0) {
        this.logger.info({ interrupted }, 'orphaned examinations interrupted at startup');
      }
    } catch (error) {
      this.logger.warn(
        { errorName: error instanceof Error ? error.name : typeof error },
        'startup orphan interruption failed; reads interrupt orphans lazily',
      );
    }
  }
}
