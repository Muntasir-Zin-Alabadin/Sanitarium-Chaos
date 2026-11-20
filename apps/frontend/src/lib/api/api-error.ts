import type { ErrorBody, ErrorCode } from '@sanitarium/contracts';

/**
 * Why a call failed:
 * - `http`: the Backend answered with a non-2xx status (envelope parsed when valid)
 * - `network`: no response (offline, DNS, CORS-less 502 from a sleeping service)
 * - `timeout`: the per-call timeout of design 4.3.2 elapsed
 * - `invalid_response`: a 2xx body that is not JSON or fails its contracts schema
 * - `no_session_token`: no valid Session_Token is held, so nothing was sent
 */
export type ApiErrorKind = 'http' | 'network' | 'timeout' | 'invalid_response' | 'no_session_token';

export interface ApiErrorDetails {
  kind: ApiErrorKind;
  method: 'GET' | 'POST';
  path: string;
  status?: number;
  error?: ErrorBody;
  requestId?: string;
  retryAfterSeconds?: number;
}

/** Error thrown by the API client. Its message never contains the Session_Token or a body. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly status?: number;
  readonly code?: ErrorCode;
  readonly error?: ErrorBody;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;

  constructor(details: ApiErrorDetails) {
    const suffix = details.error ? ` ${details.error.code}` : '';
    const status = details.status === undefined ? '' : ` ${details.status}`;
    super(`${details.method} ${details.path} failed: ${details.kind}${status}${suffix}`);
    this.name = 'ApiError';
    this.kind = details.kind;
    this.method = details.method;
    this.path = details.path;
    this.status = details.status;
    this.error = details.error;
    this.code = details.error?.code;
    this.requestId = details.requestId;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}
