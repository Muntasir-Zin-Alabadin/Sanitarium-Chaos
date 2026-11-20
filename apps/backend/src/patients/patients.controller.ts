// Patient endpoints (design 4.1 rows 5 to 7; Req 5.12, 6.1 to 6.4, 6.9, 6.15, 20.2).
// There is no Patient delete endpoint (Req 5.12). Admission validates and returns the
// Patient, writes nothing but the throttled activity update, and persists no selection.
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { PatientDetail, PatientView } from '@sanitarium/contracts';
import { EmptyBodyDto } from '../http/dto/empty-body.dto';
import { PatientIdParams } from '../http/dto/patient-id.params';
import { CurrentSessionId } from '../session/session-access';
import { SessionService } from '../session/session.service';
import { PatientViewService } from './patient-view.service';

@Controller('patients')
export class PatientsController {
  constructor(
    private readonly views: PatientViewService,
    private readonly sessions: SessionService,
  ) {}

  @Get()
  list(@CurrentSessionId() sessionId: string): Promise<PatientView[]> {
    return this.views.list(sessionId);
  }

  @Get(':patientId')
  detail(
    @CurrentSessionId() sessionId: string,
    @Param() params: PatientIdParams,
  ): Promise<PatientDetail> {
    return this.views.detail(sessionId, params.patientId);
  }

  @Post(':patientId/admit')
  @HttpCode(200)
  async admit(
    // Validated by the global ValidationPipe (empty object only); its value is not used.
    @Body() _body: EmptyBodyDto,
    @CurrentSessionId() sessionId: string,
    @Param() params: PatientIdParams,
  ): Promise<PatientView> {
    const view = await this.views.view(sessionId, params.patientId);
    // Meaningful activity (Req 3.5), recorded only after the Patient is found.
    await this.sessions.touch(sessionId);
    return view;
  }
}
