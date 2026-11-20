import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DemoLabModule } from '../demo-lab/demo-lab.module';
import { ExecutionQuotaService } from './execution-quota.service';
import { DatabaseSessionCreationLimits, SESSION_CREATION_LIMITS } from './session-creation-limits';
import { SessionGuard } from './session.guard';
import { SessionService } from './session.service';

/**
 * SessionService plus the global SessionGuard. Every route needs an active Session unless
 * marked `@PublicRoute()` (health) or `@SessionTokenOnly()` (`POST /sessions`).
 */
@Module({
  imports: [DemoLabModule],
  providers: [
    SessionService,
    ExecutionQuotaService,
    { provide: SESSION_CREATION_LIMITS, useClass: DatabaseSessionCreationLimits },
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [SessionService, ExecutionQuotaService],
})
export class SessionModule {}
