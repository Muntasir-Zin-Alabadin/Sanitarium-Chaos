import { Module } from '@nestjs/common';
import { LeaseService } from './lease.service';

/**
 * Examination and job slot leases (design 3.13). Imported by AppModule (startup reclaim)
 * and by ExaminationModule (the orchestrator's EXAMINATION and JOB leases).
 */
@Module({
  providers: [LeaseService],
  exports: [LeaseService],
})
export class LeaseModule {}
