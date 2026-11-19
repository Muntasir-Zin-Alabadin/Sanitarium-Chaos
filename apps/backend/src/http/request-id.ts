// Request ids (design 4.1 envelope `requestId`, 10). Every request gets a fresh random
// UUID, returned in `X-Request-Id` (exposed through CORS) and in error envelopes. A
// client-sent X-Request-Id is ignored, so log correlation cannot be spoofed.
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** pino-http `genReqId`: creates the id and sets the response header. */
export function generateRequestId(_req: IncomingMessage, res: ServerResponse): string {
  const id = randomUUID();
  if (!res.headersSent) res.setHeader(REQUEST_ID_HEADER, id);
  return id;
}

/** The id assigned by the logging middleware, or a new one if none was assigned yet. */
export function ensureRequestId(
  req: IncomingMessage & { id?: unknown },
  res: ServerResponse,
): string {
  if (typeof req.id === 'string' && req.id !== '') return req.id;
  const id = generateRequestId(req, res);
  req.id = id;
  return id;
}
