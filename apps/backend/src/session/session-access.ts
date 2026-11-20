// Session access levels for routes (design 3.4, 4.1; Req 2.6, 2.7, 20.1).
// SessionGuard is global (APP_GUARD), so every route needs an active Session unless it
// opts out here. Health routes are PUBLIC; `POST /sessions` is TOKEN_ONLY (it checks the
// header format but needs no existing Session, because it creates one).
import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';

export const SESSION_ACCESS = Symbol.for('sanitarium.SessionAccess');

export type SessionAccess = 'PUBLIC' | 'TOKEN_ONLY' | 'ACTIVE_SESSION';

/** No Session_Token is read (health, facility info). */
export const PublicRoute = () => SetMetadata(SESSION_ACCESS, 'PUBLIC' satisfies SessionAccess);

/** A well-formed Session_Token is required, but no Session has to exist yet. */
export const SessionTokenOnly = () =>
  SetMetadata(SESSION_ACCESS, 'TOKEN_ONLY' satisfies SessionAccess);

/** What SessionGuard attaches to the request. Holds the hash only, never the raw token. */
export interface SessionContext {
  readonly tokenHash: string;
  /** Set for ACTIVE_SESSION routes; absent on TOKEN_ONLY routes. */
  readonly sessionId?: string;
}

/** Request property used by SessionGuard (not `session`, which express-session owns). */
export const SESSION_CONTEXT_KEY = 'sanitariumSession';

export type RequestWithSession = { [SESSION_CONTEXT_KEY]?: SessionContext };

function readContext(ctx: ExecutionContext): SessionContext {
  const req = ctx.switchToHttp().getRequest<RequestWithSession>();
  const context = req[SESSION_CONTEXT_KEY];
  // A route that reads the context without the guard having set it is a programming error.
  if (context === undefined) throw new Error('SessionGuard did not run for this route');
  return context;
}

/** The token hash of a TOKEN_ONLY route. */
export const CurrentTokenHash = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => readContext(ctx).tokenHash,
);

/** The id of the active Session of an ACTIVE_SESSION route. */
export const CurrentSessionId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const { sessionId } = readContext(ctx);
    if (sessionId === undefined) throw new Error('route has no active Session');
    return sessionId;
  },
);
