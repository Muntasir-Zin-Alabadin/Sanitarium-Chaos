// Maps any thrown value to an allowed status and an ErrorBody (Req 20.5, C-4; design
// Error Handling). Pure, so it is unit-testable without HTTP.
import { HttpException } from '@nestjs/common';
import { ERROR_STATUS, type AllowedErrorStatus, type ErrorBody } from '@sanitarium/contracts';
import { ApiException, GENERIC_MESSAGES as M } from './api-exception';

export interface MappedError {
  readonly status: AllowedErrorStatus;
  readonly body: ErrorBody;
  /** True for an unexpected internal error (500). Only these are logged with the cause. */
  readonly unexpected: boolean;
}

const INTERNAL: MappedError = {
  status: 500,
  body: { code: 'INTERNAL_ERROR', message: M.INTERNAL_ERROR },
  unexpected: true,
};

function designed(body: ErrorBody): MappedError {
  return { status: ERROR_STATUS[body.code], body, unexpected: false };
}

/**
 * body-parser errors carry a `type` and a 4xx `status` (for example `entity.too.large`
 * 413, `entity.parse.failed` 400). Returns null for anything else.
 */
export function mapBodyParserError(error: unknown): ApiException | null {
  if (typeof error !== 'object' || error === null) return null;
  // Library Error objects, not parsed input: http-errors defines `status` on the
  // prototype of its named errors (PayloadTooLargeError), so read it normally.
  const { type, status } = error as { type?: unknown; status?: unknown };
  if (typeof type !== 'string' || typeof status !== 'number' || status < 400 || status >= 500) {
    return null;
  }
  if (status === 413) return ApiException.of('PAYLOAD_TOO_LARGE', M.PAYLOAD_TOO_LARGE);
  if (type === 'entity.parse.failed') return ApiException.of('VALIDATION_FAILED', M.MALFORMED_JSON);
  return ApiException.of('VALIDATION_FAILED', M.UNREADABLE_BODY);
}

/** Generic codes for HttpExceptions thrown by Nest itself (not by our code). */
function mapHttpStatus(status: number): MappedError {
  switch (status) {
    case 400:
      return designed({ code: 'VALIDATION_FAILED', message: M.VALIDATION_FAILED });
    case 401:
      return designed({ code: 'SESSION_REQUIRED', message: M.SESSION_REQUIRED });
    case 404:
      return designed({ code: 'NOT_FOUND', message: M.NOT_FOUND });
    case 413:
      return designed({ code: 'PAYLOAD_TOO_LARGE', message: M.PAYLOAD_TOO_LARGE });
    case 429:
      return designed({ code: 'RATE_LIMITED', message: M.RATE_LIMITED });
    case 503:
      return designed({ code: 'NOT_READY', message: M.NOT_READY });
    default:
      // Other 4xx (403, 405, 409 without a designed code, 415, ...) are not in the allowed
      // set; report them as an invalid request. Every 5xx is an unexpected internal error.
      if (status >= 400 && status < 500) {
        return designed({ code: 'VALIDATION_FAILED', message: M.VALIDATION_FAILED });
      }
      return INTERNAL;
  }
}

export function mapException(exception: unknown): MappedError {
  if (exception instanceof ApiException) return designed(exception.body);
  const bodyParserError = mapBodyParserError(exception);
  if (bodyParserError !== null) return designed(bodyParserError.body);
  if (exception instanceof HttpException) return mapHttpStatus(exception.getStatus());
  return INTERNAL;
}
