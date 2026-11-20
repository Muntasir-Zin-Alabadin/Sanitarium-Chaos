// HTTP setup shared by main.ts and the tests (design 2.5, 3.9, 9, 10; Req 23.3, 25.8,
// 20.5, 38.3). Order: CORS first (so every response, errors and health included, carries
// the CORS headers), then the request id and access log, helmet, the in-memory overall
// request window (429, health exempt), the 16 KB JSON body parser, then Nest routing with
// the global ValidationPipe and error envelope filter.
import type { NestApplicationOptions } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DEFAULT_LIMITS } from '@sanitarium/contracts';
import type { ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { Logger as NestPinoLogger } from 'nestjs-pino';
import type { Logger } from 'pino';
import type { AppConfig } from '../config/app-config';
import { createHttpLogger } from '../logging/logger';
import { ROOT_LOGGER } from '../logging/logging.module';
import { corsMiddleware } from './cors';
import { ErrorEnvelopeFilter } from './error-envelope.filter';
import { mapBodyParserError } from './error-mapping';
import { REQUEST_WINDOW, type RequestWindow, requestWindowMiddleware } from './request-window';
import { createValidationPipe } from './validation';

/**
 * Options for NestFactory.create / createNestApplication. The default body parsers are
 * off because configureApp registers the only one (JSON, 16 KB).
 */
export const NEST_APP_OPTIONS: NestApplicationOptions = { bodyParser: false, bufferLogs: true };

/** Turns body-parser errors (413, malformed JSON) into designed errors for the filter. */
const bodyParserErrors: ErrorRequestHandler = (err, _req, _res, next) => {
  next(mapBodyParserError(err) ?? err);
};

export function configureApp(app: NestExpressApplication, config: AppConfig): void {
  const rootLogger = app.get<symbol, Logger>(ROOT_LOGGER);
  app.useLogger(app.get(NestPinoLogger));

  app.disable('x-powered-by');
  // P0 has no per-IP logic, so the proxy's X-Forwarded-* headers are not trusted.
  app.set('trust proxy', false);

  app.use(corsMiddleware(config.FRONTEND_ORIGIN));
  app.use(createHttpLogger(rootLogger));
  app.use(helmet());
  // Best-effort in-memory window (resets on restart, not a security boundary); health exempt.
  app.use(requestWindowMiddleware(app.get<symbol, RequestWindow>(REQUEST_WINDOW)));
  app.useBodyParser('json', { limit: DEFAULT_LIMITS.requestBodyMaxBytes });
  app.use(bodyParserErrors);

  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new ErrorEnvelopeFilter(rootLogger));
}
