// Finding endpoints (design 4.1 rows 12 and 13; Req 15.12, 20.2, 20.5).
// Autopsy takes an empty object only (EmptyBodyDto) and counts as Session activity (Req 3.5).
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { AutopsyView, FindingDetailView } from '@sanitarium/contracts';

import { EmptyBodyDto } from '../http/dto/empty-body.dto';
import { FindingIdParams } from '../http/dto/finding.dto';
import { CurrentSessionId } from '../session/session-access';
import { SessionService } from '../session/session.service';
import { AutopsyService } from './autopsy.service';
import { FindingViewService } from './finding-view.service';

@Controller('findings')
export class FindingsController {
  constructor(
    private readonly autopsies: AutopsyService,
    private readonly views: FindingViewService,
    private readonly sessions: SessionService,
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

  @Get(':id')
  view(
    @CurrentSessionId() sessionId: string,
    @Param() params: FindingIdParams,
  ): Promise<FindingDetailView> {
    return this.views.view(sessionId, params.id);
  }
}
