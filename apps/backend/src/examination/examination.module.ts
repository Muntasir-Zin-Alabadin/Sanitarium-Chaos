import { Module } from '@nestjs/common';

import { DemoLabModule } from '../demo-lab/demo-lab.module';
import { GenerationModule } from '../generation/generation.module';
import { LeaseModule } from '../lease/lease.module';
import { SessionModule } from '../session/session.module';
import { ExaminationRetentionService } from './examination-retention.service';
import { RUN_TIMERS, SYSTEM_TIMERS } from './examination-run';
import { ExaminationViewService } from './examination-view.service';
import { ExaminationOrchestrator } from './examination.orchestrator';
import { ExaminationsController } from './examinations.controller';
import { OrphanInterruptionService } from './orphan-interruption.service';

/** The synchronous Examination pipeline and its endpoints (design 3.11, 4.1 rows 8 to 11). */
@Module({
  imports: [SessionModule, DemoLabModule, GenerationModule, LeaseModule],
  providers: [
    ExaminationOrchestrator,
    ExaminationViewService,
    OrphanInterruptionService,
    ExaminationRetentionService,
    // Process timers of in-flight runs; tests replace them with a manual clock.
    { provide: RUN_TIMERS, useValue: SYSTEM_TIMERS },
  ],
  controllers: [ExaminationsController],
  exports: [ExaminationViewService],
})
export class ExaminationModule {}
