import { Module } from '@nestjs/common';

import { DemoLabModule } from '../demo-lab/demo-lab.module';
import { GenerationModule } from '../generation/generation.module';
import { SessionModule } from '../session/session.module';
import { ExaminationViewService } from './examination-view.service';
import { ExaminationOrchestrator } from './examination.orchestrator';
import { ExaminationsController } from './examinations.controller';

/** The synchronous Examination pipeline and its endpoints (design 3.11, 4.1 rows 8 to 11). */
@Module({
  imports: [SessionModule, DemoLabModule, GenerationModule],
  providers: [ExaminationOrchestrator, ExaminationViewService],
  controllers: [ExaminationsController],
  exports: [ExaminationViewService],
})
export class ExaminationModule {}
