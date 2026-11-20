// Finding endpoints (design 4.1 rows 12, 13 and 16; Req 15.12, 18, 20.2, 20.5).
// Autopsy and Verify Cure take an empty object only (EmptyBodyDto) and count as Session
// activity (Req 3.5).
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { AutopsyView, FindingDetailView, VerifyCureResponse } from '@sanitarium/contracts';

import { EmptyBodyDto } from '../http/dto/empty-body.dto';
import { FindingIdParams } from '../http/dto/finding.dto';
import { CurrentSessionId } from '../session/session-access';
import { SessionService } from '../session/session.service';
import { VerificationService } from '../verification/verification.service';
import { AutopsyService } from './autopsy.service';
import { FindingViewService } from './finding-view.service';

@Controller('findings')
export class FindingsController {
  constructor(
    private readonly autopsies: AutopsyService,
    private readonly views: FindingViewService,
    private readonly sessions: SessionService,
    private readonly verification: VerificationService,
  ) {}

  @Post(':id/autopsy')
  @HttpCode(200)
  async autopsy(
    // Validated by the global ValidationPipe (empty object only); its value is not used.
    @Body() _body: EmptyBodyDto,
    @CurrentSessionId() sessionId: string,
    @Param() params: FindingIdParams,
  ): Promise<AutopsyView> {
    const view = await this.autopsies.getOrCreate(sessionId, params.id);
    await this.sessions.touch(sessionId);
    return view;
  }

  /** Verify Cure (design 3.8, 4.1 row 16). Each call is a new attempt; counts as activity. */
  @Post(':id/verify-cure')
  @HttpCode(200)
  async verifyCure(
    // Validated by the global ValidationPipe (empty object only); its value is not used.
    @Body() _body: EmptyBodyDto,
    @CurrentSessionId() sessionId: string,
    @Param() params: FindingIdParams,
  ): Promise<VerifyCureResponse> {
    const response = await this.verification.verify(sessionId, params.id);
    await this.sessions.touch(sessionId);
    return response;
  }

  @Get(':id')
  view(
    @CurrentSessionId() sessionId: string,
    @Param() params: FindingIdParams,
  ): Promise<FindingDetailView> {
    return this.views.view(sessionId, params.id);
  }
}
