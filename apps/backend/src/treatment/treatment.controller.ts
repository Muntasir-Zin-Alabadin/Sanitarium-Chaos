// Apply Treatment and Reset Patient endpoints (design 4.1 rows 14 and 15; Req 17, 19, 20.5).
// Both take an empty object only (EmptyBodyDto) and count as Session activity (Req 3.5).
import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import type { ApplyTreatmentResponse, ResetPatientResponse } from '@sanitarium/contracts';

import { EmptyBodyDto } from '../http/dto/empty-body.dto';
import { PatientIdParams } from '../http/dto/patient-id.params';
import { CurrentSessionId } from '../session/session-access';
import { SessionService } from '../session/session.service';
import { TreatmentService } from './treatment.service';

@Controller('patients')
export class TreatmentController {
  constructor(
    private readonly treatments: TreatmentService,
    private readonly sessions: SessionService,
  ) {}

  @Post(':patientId/treatment')
  @HttpCode(200)
  async apply(
    // Validated by the global ValidationPipe (empty object only); its value is not used.
    @Body() _body: EmptyBodyDto,
    @CurrentSessionId() sessionId: string,
    @Param() params: PatientIdParams,
  ): Promise<ApplyTreatmentResponse> {
    const result = await this.treatments.apply(sessionId, params.patientId);
    await this.sessions.touch(sessionId);
    return result;
  }

  @Post(':patientId/reset')
  @HttpCode(200)
  async reset(
    @Body() _body: EmptyBodyDto,
    @CurrentSessionId() sessionId: string,
    @Param() params: PatientIdParams,
  ): Promise<ResetPatientResponse> {
    const result = await this.treatments.reset(sessionId, params.patientId);
    await this.sessions.touch(sessionId);
    return result;
  }
}
