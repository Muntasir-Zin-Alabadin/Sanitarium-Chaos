// Examination endpoints (design 4.1 rows 8 to 11; Req 7.3, 7.9, 7.12, 7.13, 20.2, 20.5).
// The handlers do not listen to the client socket: a disconnect never cancels a run.
import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { ExaminationSummary, ExaminationView } from '@sanitarium/contracts';
import type { Response } from 'express';

import {
  EXAMINATION_LIST_MAX,
  ExaminationIdParams,
  ListExaminationsQuery,
  StartExaminationDto,
} from '../http/dto/examination.dto';
import { EmptyBodyDto } from '../http/dto/empty-body.dto';
import { PatientIdParams } from '../http/dto/patient-id.params';
import { CurrentSessionId } from '../session/session-access';
import { SessionService } from '../session/session.service';
import { ExaminationViewService } from './examination-view.service';
import { ExaminationOrchestrator } from './examination.orchestrator';

@Controller()
export class ExaminationsController {
  constructor(
    private readonly orchestrator: ExaminationOrchestrator,
    private readonly views: ExaminationViewService,
    private readonly sessions: SessionService,
  ) {}

  /** 200 with a terminal Examination, or 202 with a RUNNING one (idempotent repeat). */
  @Post('examinations')
  async start(
    @Body() body: StartExaminationDto,
    @CurrentSessionId() sessionId: string,
    @Res() res: Response,
  ): Promise<void> {
    const outcome = await this.orchestrator.start(sessionId, body.patientId, body.clientRequestId);
    await this.sessions.touch(sessionId); // meaningful activity (Req 3.5)
    res.status(outcome.httpStatus).json(outcome.view);
  }

  @Get('examinations/:id')
  view(
    @CurrentSessionId() sessionId: string,
    @Param() params: ExaminationIdParams,
  ): Promise<ExaminationView> {
    return this.views.view(sessionId, params.id);
  }

  @Post('examinations/:id/continue')
  @HttpCode(200)
  async continue(
    // Validated by the global ValidationPipe (empty object only); its value is not used.
    @Body() _body: EmptyBodyDto,
    @CurrentSessionId() sessionId: string,
    @Param() params: ExaminationIdParams,
  ): Promise<ExaminationView> {
    const view = await this.orchestrator.continue(sessionId, params.id);
    await this.sessions.touch(sessionId);
    return view;
  }

  @Get('patients/:patientId/examinations')
  list(
    @CurrentSessionId() sessionId: string,
    @Param() params: PatientIdParams,
    @Query() query: ListExaminationsQuery,
  ): Promise<ExaminationSummary[]> {
    return this.views.list(sessionId, params.patientId, query.limit ?? EXAMINATION_LIST_MAX);
  }
}
