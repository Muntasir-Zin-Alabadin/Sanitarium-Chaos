// Global exception filter (design Error Handling, 4.1 note c; Req 20.5 with C-4).
// Every error leaves as `{ error: { code, message, field?, limit?, retryAfterSeconds? },
// requestId }` with an allowed status and no stack, SQL, payload or internals. The
// cause of an unexpected error is logged through the redacting logger only.
import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import type { ErrorEnvelope } from '@sanitarium/contracts';
import type { Request, Response } from 'express';
import type { Logger } from 'pino';
import { mapException } from './error-mapping';
import { ensureRequestId } from './request-id';

@Catch()
export class ErrorEnvelopeFilter implements ExceptionFilter {
  constructor(private readonly rootLogger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const requestId = ensureRequestId(req, res);
    const mapped = mapException(exception);
    const log = req.log ?? this.rootLogger;

    if (mapped.unexpected) {
      log.error({ err: exception, requestId, code: mapped.body.code }, 'request.unexpected_error');
    }
    if (res.headersSent) {
      // Nothing more can be sent; close the connection so the client sees a failure.
      res.end();
      return;
    }

    const envelope: ErrorEnvelope = { error: mapped.body, requestId };
    if (mapped.body.retryAfterSeconds !== undefined) {
      res.setHeader('Retry-After', String(mapped.body.retryAfterSeconds));
    }
    res.status(mapped.status).json(envelope);
  }
}
