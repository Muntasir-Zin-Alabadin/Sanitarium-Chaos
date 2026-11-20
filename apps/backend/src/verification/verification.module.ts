import { Module } from '@nestjs/common';

import { DemoLabModule } from '../demo-lab/demo-lab.module';
import { SessionModule } from '../session/session.module';
import { VerificationViewService } from './verification-view.service';
import { VerificationService } from './verification.service';

/** Verify Cure (design 3.8). The endpoint lives in FindingsController (`/findings/:id`). */
@Module({
  imports: [DemoLabModule, SessionModule],
  providers: [VerificationService, VerificationViewService],
  exports: [VerificationService, VerificationViewService],
})
export class VerificationModule {}
