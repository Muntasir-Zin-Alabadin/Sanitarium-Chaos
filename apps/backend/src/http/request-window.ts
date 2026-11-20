// Overall request window (task 3.7; design 3.13, 11, 4.1 note e; Req 38.3, 38.8, 38.19,
// 38.22, 38.23, 38.25).
//
// BEST EFFORT ONLY. NOT A SECURITY BOUNDARY.
// - The window lives in process memory and resets on every restart (Render Free restarts
//   and sleeps at any time). After a restart at most one extra window of requests
//   (REQUEST_WINDOW_PER_MINUTE, default 120) is admitted. No database-backed limit resets.
// - Abuse protection relies on the database-backed controls: the Session creation budget,
//   the active Session cap, the storage guard, the slot leases, the per-Session execution
//   quota and the Gemini counters.
// - One window per process for all clients. A per-client key would need the client IP,
//   which requires trusting the Render proxy's X-Forwarded-For; trust proxy stays off in
//   P0 (D-19, design 9), so a per-IP key would be the proxy's address anyway.
// - Sliding log over the last 60 s of a monotonic process clock (allowed: it decides no
//   persisted state). Rejected requests are not recorded, so a burst does not extend the
//   lockout. Memory is at most `limit` timestamps.
// - Health routes are exempt (Awakening polling is never blocked). CORS preflights end in
//   the CORS middleware before this one, so they are not counted either.
import { performance } from 'node:perf_hooks';
import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { ErrorEnvelope, LimitInfo } from '@sanitarium/contracts';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { GENERIC_MESSAGES } from './api-exception';
import { ensureRequestId } from './request-id';

export const REQUEST_WINDOW_SECONDS = 60;
const WINDOW_MS = REQUEST_WINDOW_SECONDS * 1000;

/** DI token of the process-wide RequestWindow (tests override it with a manual clock). */
export const REQUEST_WINDOW = Symbol.for('sanitarium.RequestWindow');

/** Milliseconds from a monotonic clock. */
export type MonotonicClock = () => number;

export type WindowDecision =
  { readonly admitted: true } | { readonly admitted: false; readonly retryAfterSeconds: number };

export class RequestWindow {
  /** Admission times inside the window, oldest first. */
  private readonly admittedAt: number[] = [];

  constructor(
    readonly limit: number,
    private readonly now: MonotonicClock = () => performance.now(),
  ) {}

  /** Admits and records one request, or says how long until a slot frees (at least 1 s). */
  tryAdmit(): WindowDecision {
    const t = this.now();
    while (this.admittedAt.length > 0 && this.admittedAt[0]! <= t - WINDOW_MS) {
      this.admittedAt.shift();
    }
    if (this.admittedAt.length < this.limit) {
      this.admittedAt.push(t);
      return { admitted: true };
    }
    const oldest = this.admittedAt[0]!;
    return {
      admitted: false,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + WINDOW_MS - t) / 1000)),
    };
  }

  limitInfo(): LimitInfo {
    return {
      scope: 'global',
      name: 'overall_request_rate',
      store: 'memory',
      limit: this.limit,
      windowSeconds: REQUEST_WINDOW_SECONDS,
    };
  }
}

/** True for the Health_Endpoints (`/health/live`, `/health/ready`), exempt from the window. */
export function isHealthPath(path: string): boolean {
  return path === '/health' || path.startsWith('/health/');
}

/**
 * Express middleware. Registered after CORS (so the 429 carries the CORS headers) and the
 * request logger (so it has a request id and is logged), before the body parser.
 */
export function requestWindowMiddleware(window: RequestWindow): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isHealthPath(req.path)) {
      next();
      return;
    }
    const decision = window.tryAdmit();
    if (decision.admitted) {
      next();
      return;
    }
    const requestId = ensureRequestId(req, res);
    const limit = window.limitInfo();
    req.log?.info({ limit: limit.name, store: limit.store }, 'limiter.reject');
    const envelope: ErrorEnvelope = {
      error: {
        code: 'RATE_LIMITED',
        message: GENERIC_MESSAGES.RATE_LIMITED,
        limit,
        retryAfterSeconds: decision.retryAfterSeconds,
      },
      requestId,
    };
    res.setHeader('Retry-After', String(decision.retryAfterSeconds));
    res.status(429).json(envelope);
  };
}

/** Provides one RequestWindow per application instance (a restart starts empty). */
@Global()
@Module({})
export class RequestWindowModule {
  static forRoot(): DynamicModule {
    return {
      module: RequestWindowModule,
      providers: [
        {
          provide: REQUEST_WINDOW,
          inject: [APP_CONFIG],
          useFactory: (config: AppConfig) => new RequestWindow(config.REQUEST_WINDOW_PER_MINUTE),
        },
      ],
      exports: [REQUEST_WINDOW],
    };
  }
}
