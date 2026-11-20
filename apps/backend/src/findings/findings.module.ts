import { Module } from '@nestjs/common';

import { DemoLabModule } from '../demo-lab/demo-lab.module';
import { SessionModule } from '../session/session.module';
import { AutopsyService } from './autopsy.service';
import { FindingViewService } from './finding-view.service';
import { FindingsController } from './findings.controller';

/** Autopsy and finding reads (design 3.7.7, 4.1 rows 12 and 13). */
@Module({
  imports: [SessionModule, DemoLabModule],
  providers: [AutopsyService, FindingViewService],
  controllers: [FindingsController],
  exports: [AutopsyService, FindingViewService],
})
export class FindingsModule {}
