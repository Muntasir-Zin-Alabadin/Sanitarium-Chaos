// Wires the redacting root logger into Nest through nestjs-pino (design 10).
// The HTTP middleware is registered by configureApp (before the body parser, so every
// response has a request id); nestjs-pino reuses `req.log` from it (`useExisting`).
import { type DynamicModule, Global, Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { Logger } from 'pino';

/** DI token for the root pino logger. */
export const ROOT_LOGGER = Symbol.for('sanitarium.RootLogger');

@Global()
@Module({})
export class AppLoggingModule {
  static forRoot(rootLogger: Logger): DynamicModule {
    return {
      module: AppLoggingModule,
      imports: [LoggerModule.forRoot({ pinoHttp: { logger: rootLogger }, useExisting: true })],
      providers: [{ provide: ROOT_LOGGER, useValue: rootLogger }],
      exports: [ROOT_LOGGER],
    };
  }
}
