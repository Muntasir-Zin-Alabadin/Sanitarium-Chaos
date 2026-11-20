import { Module } from '@nestjs/common';

import { DemoLabModule } from '../demo-lab/demo-lab.module';
import { SessionModule } from '../session/session.module';
import { TreatmentController } from './treatment.controller';
import { TreatmentService } from './treatment.service';

/** Apply Treatment and Reset Patient (design 3.8, 4.1 rows 14 and 15). */
@Module({
  imports: [SessionModule, DemoLabModule],
  providers: [TreatmentService],
  controllers: [TreatmentController],
  exports: [TreatmentService],
})
export class TreatmentModule {}
