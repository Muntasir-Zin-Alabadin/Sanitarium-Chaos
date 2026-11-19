import { z } from 'zod';

import type { AllowedErrorStatus } from './constants';

// Error envelope (design 4.1 note c, Error Handling table, Req 20.5 with C-4).
// Messages never carry tokens, payloads, stack traces, SQL or internals.

export const ErrorCode = z.enum([
  'MALFORMED_SESSION_TOKEN',
  'UNKNOWN_FIELD',
  'VALIDATION_FAILED',
  'EXTERNAL_NOT_AVAILABLE',
  'NOT_APPLICABLE',
  'SESSION_REQUIRED',
  'SESSION_EXPIRED',
  'NOT_FOUND',
  'EXAMINATION_IN_PROGRESS',
  'NOT_BASELINE_FAILED',
  'PAYLOAD_TOO_LARGE',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'CAPACITY',
  'NOT_READY',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** HTTP status of every error code. 500 is only for an unexpected internal error. */
export const ERROR_STATUS: Readonly<Record<ErrorCode, AllowedErrorStatus>> = {
  MALFORMED_SESSION_TOKEN: 400,
  UNKNOWN_FIELD: 400,
  VALIDATION_FAILED: 400,
  EXTERNAL_NOT_AVAILABLE: 400,
  NOT_APPLICABLE: 400,
  SESSION_REQUIRED: 401,
  SESSION_EXPIRED: 401,
  NOT_FOUND: 404,
  EXAMINATION_IN_PROGRESS: 409,
  NOT_BASELINE_FAILED: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  CAPACITY: 503,
  NOT_READY: 503,
};

export const LimitScope = z.enum(['session', 'global']);
export type LimitScope = z.infer<typeof LimitScope>;

/** Where a limit's state lives (Req 38.19, 38.25). */
export const LimitStore = z.enum(['database', 'memory']);
export type LimitStore = z.infer<typeof LimitStore>;

export const LimitName = z.enum([
  'session_creation_rate',
  'overall_request_rate',
  'active_sessions',
  'storage',
  'examination_slots',
  'active_jobs',
  'session_execution_quota',
]);
export type LimitName = z.infer<typeof LimitName>;

export const LimitInfo = z
  .object({
    scope: LimitScope,
    name: LimitName,
    store: LimitStore,
    limit: z.number().int().min(0),
    windowSeconds: z.number().int().min(0),
    remaining: z.number().int().min(0).optional(), // per-Session quota (Req 11.5)
    resetsAt: z.iso.datetime().optional(),
  })
  .strict();
export type LimitInfo = z.infer<typeof LimitInfo>;

export const ErrorBody = z
  .object({
    code: ErrorCode,
    message: z.string().min(1).max(300),
    field: z.string().max(200).optional(),
    limit: LimitInfo.optional(),
    retryAfterSeconds: z.number().int().min(0).optional(),
  })
  .strict();
export type ErrorBody = z.infer<typeof ErrorBody>;

export const ErrorEnvelope = z
  .object({
    error: ErrorBody,
    requestId: z.string().min(1).max(64),
  })
  .strict();
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;
