// Session endpoints (design 4.1 rows 3 and 4; Req 2.2 to 2.7, 2.11).
import { Body, Controller, Get, HttpCode, Inject, Post, Res } from '@nestjs/common';
import type { SessionView } from '@sanitarium/contracts';
import type { Response } from 'express';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import { EmptyBodyDto } from '../http/dto/empty-body.dto';
import { PatientViewService } from '../patients/patient-view.service';
import { CurrentSessionId, CurrentTokenHash, SessionTokenOnly } from './session-access';
import { SessionService } from './session.service';

@Controller()
export class SessionController {
  constructor(
    private readonly sessions: SessionService,
    private readonly views: PatientViewService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Create or resume the Session of the presented token: 201 with `created: true` for a new
   * Session, 200 with `created: false` for an existing one. Resume reads only (Req 3.4).
   */
  @Post('sessions')
  @SessionTokenOnly()
  @HttpCode(200)
  async createOrResume(
    @CurrentTokenHash() tokenHash: string,
    // Validated by the global ValidationPipe (empty object only); its value is not used.
    @Body() _body: EmptyBodyDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionView> {
    const { sessionId, created } = await this.sessions.createOrResume(tokenHash);
    const session = await this.sessions.readActive(sessionId);
    // Only possible with a TTL shorter than one request; report it as an expired Session.
    if (session === null) throw ApiException.of('SESSION_EXPIRED', M.SESSION_EXPIRED);
    if (created) res.status(201);
    return this.views.sessionView(session, created, this.config.EXECUTIONS_PER_SESSION_DAY);
  }

  /** The active Session (read only, no activity update). */
  @Get('session')
  async current(@CurrentSessionId() sessionId: string): Promise<SessionView> {
    const session = await this.sessions.readActive(sessionId);
    if (session === null) throw ApiException.of('SESSION_EXPIRED', M.SESSION_EXPIRED);
    return this.views.sessionView(session, false, this.config.EXECUTIONS_PER_SESSION_DAY);
  }
}
