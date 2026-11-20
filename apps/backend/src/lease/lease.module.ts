import { Module } from '@nestjs/common';
import { LeaseService } from './lease.service';

/**
 * Examination and job slot leases (design 3.13). Imported by AppModule so the startup
 * reclaim runs; the orchestrator starts using it in task 3.4.
 */
@Module({
  providers: [LeaseService],
  exports: [LeaseService],
})
export class LeaseModule {}
