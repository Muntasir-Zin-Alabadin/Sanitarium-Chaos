// SessionGuard (design 3.4, 4.1 note d; Req 2.6, 2.7, 2.8, 20.1; security rules).
// Global guard. For every route that is not PUBLIC it reads `X-Session-Token`:
//   missing                         401 SESSION_REQUIRED
//   not ^[A-Za-z0-9_-]{43}$         400 MALFORMED_SESSION_TOKEN
//   unknown or expired (DB now())   401 SESSION_EXPIRED   (ACTIVE_SESSION routes only)
// Only the SHA-256 hash is kept on the request; the raw token goes nowhere else.
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isValidSessionToken } from '@sanitarium/contracts';
import type { Request } from 'express';
import { ApiException, GENERIC_MESSAGES as M } from '../http/api-exception';
import {
  SESSION_ACCESS,
  SESSION_CONTEXT_KEY,
  type RequestWithSession,
  type SessionAccess,
} from './session-access';
import { hashSessionToken } from './session-token-hash';
import { SessionService } from './session.service';

/** Header name as Node lower-cases it. */
const HEADER = 'x-session-token';

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access =
      this.reflector.getAllAndOverride<SessionAccess | undefined>(SESSION_ACCESS, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'ACTIVE_SESSION';
    if (access === 'PUBLIC') return true;

    const req = context.switchToHttp().getRequest<Request & RequestWithSession>();
    const header = req.headers[HEADER];
    if (header === undefined || header === '') {
      throw ApiException.of('SESSION_REQUIRED', M.SESSION_REQUIRED);
    }
    // A repeated header arrives as a joined string or an array; neither is canonical.
    if (!isValidSessionToken(header)) {
      throw ApiException.of('MALFORMED_SESSION_TOKEN', M.MALFORMED_SESSION_TOKEN, {
        field: 'X-Session-Token',
      });
    }
    const tokenHash = hashSessionToken(header);

    if (access === 'TOKEN_ONLY') {
      req[SESSION_CONTEXT_KEY] = { tokenHash };
      return true;
    }
    const sessionId = await this.sessions.findActiveSessionId(tokenHash);
    if (sessionId === null) throw ApiException.of('SESSION_EXPIRED', M.SESSION_EXPIRED);
    req[SESSION_CONTEXT_KEY] = { tokenHash, sessionId };
    return true;
  }
}
