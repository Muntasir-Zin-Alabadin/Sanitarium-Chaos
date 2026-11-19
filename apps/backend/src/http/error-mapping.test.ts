import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { ALLOWED_ERROR_STATUSES, ERROR_STATUS } from '@sanitarium/contracts';
import { ApiException, GENERIC_MESSAGES } from './api-exception';
import { mapBodyParserError, mapException } from './error-mapping';

describe('mapException', () => {
  it('keeps a designed ApiException body and takes the status from ERROR_STATUS', () => {
    const mapped = mapException(
      ApiException.of('CAPACITY', 'Facility at capacity.', { retryAfterSeconds: 30 }),
    );
    expect(mapped).toEqual({
      status: 503,
      body: { code: 'CAPACITY', message: 'Facility at capacity.', retryAfterSeconds: 30 },
      unexpected: false,
    });
  });

  it('maps an unknown thrown value to 500 INTERNAL_ERROR with a generic message', () => {
    const mapped = mapException(new Error('SELECT * FROM session WHERE token_hash = ...'));
    expect(mapped.status).toBe(500);
    expect(mapped.unexpected).toBe(true);
    expect(mapped.body).toEqual({
      code: 'INTERNAL_ERROR',
      message: GENERIC_MESSAGES.INTERNAL_ERROR,
    });
  });

  it('maps Nest HttpExceptions to generic codes without echoing their message', () => {
    expect(mapException(new NotFoundException('Cannot GET /secret/path')).body).toEqual({
      code: 'NOT_FOUND',
      message: GENERIC_MESSAGES.NOT_FOUND,
    });
    expect(mapException(new BadRequestException('Unexpected token } in JSON')).body.code).toBe(
      'VALIDATION_FAILED',
    );
    // 403 is not in the allowed set: reported as an invalid request.
    expect(mapException(new ForbiddenException()).status).toBe(400);
    expect(mapException(new HttpException('teapot', 418)).status).toBe(400);
    expect(mapException(new HttpException('bad gateway', 502))).toMatchObject({
      status: 500,
      unexpected: true,
    });
  });

  it('only ever returns allowed statuses', () => {
    const allowed: readonly number[] = ALLOWED_ERROR_STATUSES;
    for (const status of [400, 401, 402, 403, 404, 405, 409, 413, 415, 429, 500, 501, 503, 504]) {
      expect(allowed).toContain(mapException(new HttpException('x', status)).status);
    }
    for (const code of Object.keys(ERROR_STATUS) as (keyof typeof ERROR_STATUS)[]) {
      expect(allowed).toContain(mapException(ApiException.of(code, 'm')).status);
    }
  });
});

describe('mapBodyParserError', () => {
  it('maps entity.too.large to 413 PAYLOAD_TOO_LARGE (status on the prototype)', () => {
    // http-errors puts `status` on the prototype of PayloadTooLargeError.
    class PayloadTooLargeError extends Error {}
    Object.defineProperty(PayloadTooLargeError.prototype, 'status', { value: 413 });
    const error = Object.assign(new PayloadTooLargeError('request entity too large'), {
      type: 'entity.too.large',
    });
    expect(mapBodyParserError(error)?.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('maps entity.parse.failed to 400 with a generic message', () => {
    const error = Object.assign(new SyntaxError('Unexpected token s in JSON at position 3'), {
      type: 'entity.parse.failed',
      status: 400,
    });
    expect(mapBodyParserError(error)?.body).toEqual({
      code: 'VALIDATION_FAILED',
      message: GENERIC_MESSAGES.MALFORMED_JSON,
    });
  });

  it('ignores errors that are not body-parser client errors', () => {
    expect(mapBodyParserError(new Error('x'))).toBeNull();
    expect(
      mapBodyParserError(Object.assign(new Error('x'), { type: 'y', status: 500 })),
    ).toBeNull();
    expect(mapBodyParserError('text')).toBeNull();
  });
});
