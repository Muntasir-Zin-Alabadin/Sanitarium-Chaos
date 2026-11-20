// Designed API errors (design 4.1 note c, Error Handling table; Req 20.5 with C-4).
// Code that rejects a request throws ApiException; the global filter turns it into the
// error envelope. The status always comes from ERROR_STATUS, so only the allowed
// statuses (400, 401, 404, 409, 413, 429, 500, 503) can be produced.
import { HttpException } from '@nestjs/common';
import { ERROR_STATUS, type ErrorBody, type ErrorCode } from '@sanitarium/contracts';

export class ApiException extends HttpException {
  readonly body: ErrorBody;

  constructor(body: ErrorBody) {
    super(body.message, ERROR_STATUS[body.code]);
    this.body = body;
    this.name = 'ApiException';
  }

  static of(code: ErrorCode, message: string, extra: Omit<ErrorBody, 'code' | 'message'> = {}) {
    return new ApiException({ code, message, ...extra });
  }
}

/** Fixed, generic messages. They never echo input, paths, SQL or internals. */
export const GENERIC_MESSAGES = {
  VALIDATION_FAILED: 'The request is invalid.',
  INVALID_FIELD: 'A field has an invalid value.',
  UNKNOWN_FIELD: 'The request contains a field that is not allowed.',
  MALFORMED_JSON: 'The request body is not valid JSON.',
  UNREADABLE_BODY: 'The request body could not be read.',
  PAYLOAD_TOO_LARGE: 'The request body is too large.',
  SESSION_REQUIRED: 'A session is required.',
  MALFORMED_SESSION_TOKEN: 'The session token is malformed.',
  SESSION_EXPIRED: 'The session has expired or does not exist.',
  EXTERNAL_NOT_AVAILABLE: 'Only Demo_Lab selections are available in this release.',
  NOT_FOUND: 'The requested resource was not found.',
  EXAMINATION_IN_PROGRESS: 'An Examination is running for this Patient. Try again when it ends.',
  NOT_BASELINE_FAILED: 'Only an Examination whose baseline failed can be continued.',
  TREATMENT_NOT_APPLICABLE: 'Only the AI code suggestion is available for this Patient.',
  AUTOPSY_NOT_APPLICABLE: 'A valid rejection has no Autopsy.',
  RATE_LIMITED: 'Too many requests. Try again later.',
  SESSION_EXECUTION_QUOTA:
    'The execution quota of this session is used up. Try again after the quota window resets.',
  SESSION_CREATION_RATE: 'Too many new sessions were started recently. Try again shortly.',
  CAPACITY_SESSIONS: 'The facility has reached its active session limit. Try again later.',
  CAPACITY_STORAGE:
    'The facility storage is nearly full, so no new session can start. Try again later.',
  CAPACITY_EXAMINATION: 'All Examination slots are in use. Try again later.',
  CAPACITY_JOB: 'All execution job slots are in use. Try again later.',
  NOT_READY: 'The service is not ready. Try again later.',
  INTERNAL_ERROR: 'An unexpected internal error occurred.',
} as const;
