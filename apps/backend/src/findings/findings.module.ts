import { Module } from '@nestjs/common';

import { DemoLabModule } from '../demo-lab/demo-lab.module';
import { GeminiBudgetModule } from '../gemini/gemini-budget';
import { GeminiModule } from '../gemini/gemini.module';
import { SessionModule } from '../session/session.module';
import { VerificationModule } from '../verification/verification.module';
import { AutopsyGenerator } from './autopsy-generator';
import { AutopsyService } from './autopsy.service';
import { FindingViewService } from './finding-view.service';
import { FindingsController } from './findings.controller';

/** Autopsy, Verify Cure and finding reads (design 3.7.7, 3.8, 4.1 rows 12, 13, 16). */
@Module({
  imports: [SessionModule, DemoLabModule, VerificationModule, GeminiModule, GeminiBudgetModule],
  providers: [AutopsyService, AutopsyGenerator, FindingViewService],
  controllers: [FindingsController],
  exports: [AutopsyService, FindingViewService],
})
export class FindingsModule {}
