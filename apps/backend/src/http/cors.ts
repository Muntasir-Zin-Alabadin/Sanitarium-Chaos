// CORS policy (design 3.9, 2.5; Req 23.3, 21.11; security steering "HTTP hardening").
//
// Registered as the first middleware so every response carries the headers, including
// health, 401, 413, 429, 503 and the error envelope. The origin match is exact string
// equality with FRONTEND_ORIGIN (no wildcard, no suffix or case-insensitive match).
import type { NextFunction, Request, RequestHandler, Response } from 'express';

export const CORS_ALLOWED_METHODS = 'GET, POST, OPTIONS';
export const CORS_ALLOWED_HEADERS = 'Content-Type, X-Session-Token';
export const CORS_EXPOSED_HEADERS = 'Retry-After, X-Request-Id';
export const CORS_MAX_AGE_SECONDS = 600;

/** True only when the request `Origin` is exactly the configured Frontend origin. */
export function isAllowedOrigin(requestOrigin: string | undefined, allowedOrigin: string): boolean {
  return typeof requestOrigin === 'string' && requestOrigin === allowedOrigin;
}

/**
 * Express middleware for the CORS policy. A preflight (OPTIONS with
 * Access-Control-Request-Method) ends here with 204; the allow headers are sent only
 * for the allowed origin, so the browser blocks any other origin. Credentials are never
 * allowed (the Session_Token is a header, not a cookie).
 */
export function corsMiddleware(allowedOrigin: string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.vary('Origin');
    const origin = req.headers.origin;
    const allowed = isAllowedOrigin(origin, allowedOrigin);
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Access-Control-Expose-Headers', CORS_EXPOSED_HEADERS);
    }

    const isPreflight =
      req.method === 'OPTIONS' && req.headers['access-control-request-method'] !== undefined;
    if (!isPreflight) {
      next();
      return;
    }
    if (allowed) {
      res.setHeader('Access-Control-Allow-Methods', CORS_ALLOWED_METHODS);
      res.setHeader('Access-Control-Allow-Headers', CORS_ALLOWED_HEADERS);
      res.setHeader('Access-Control-Max-Age', String(CORS_MAX_AGE_SECONDS));
    }
    res.status(204).setHeader('Content-Length', '0');
    res.end();
  };
}
