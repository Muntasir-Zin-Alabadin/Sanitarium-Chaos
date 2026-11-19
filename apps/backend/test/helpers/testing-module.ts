// Nest testing module builder for unit and integration tests (design 8.3, Req 32.6).
// Live Gemini is never called in tests: pass a scriptable fake as `geminiGateway`
// and it replaces the gateway provider through Nest DI.
import type { Server } from 'node:http';
import {
  type InjectionToken,
  Module,
  type ModuleMetadata,
  type Provider,
  type Type,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import type { DestinationStream } from 'pino';
import { AppModule } from '../../src/app.module';
import type { AppConfig } from '../../src/config/app-config';
import { configureApp, NEST_APP_OPTIONS } from '../../src/http/configure-app';
import { createTestConfig } from './test-config';

/**
 * Placeholder DI token for the GeminiGateway port. Task 4.6 adds the port and its
 * token in src/; replace this export with a re-export of that token then.
 */
export const GEMINI_GATEWAY: InjectionToken = Symbol.for('sanitarium.GeminiGateway');

export interface ProviderOverride {
  readonly token: InjectionToken;
  readonly useValue: unknown;
}

export interface TestingModuleOptions {
  /** Modules to import. Defaults to the full AppModule built with `config`. */
  readonly imports?: ModuleMetadata['imports'];
  /** Config for the default AppModule. Defaults to `createTestConfig()`. */
  readonly config?: AppConfig;
  /** Extra providers registered next to the imports. */
  readonly providers?: Provider[];
  /** Fake GeminiGateway that replaces the GEMINI_GATEWAY provider. */
  readonly geminiGateway?: unknown;
  /** Any other provider replacements. */
  readonly overrides?: readonly ProviderOverride[];
}

/**
 * Compiles a Nest testing module. Creating a second module against the same database
 * is the "simulated restart" of Req 32.11 (in-memory state starts empty).
 * Callers close it with `moduleRef.close()`.
 */
export async function createTestingModule(
  options: TestingModuleOptions = {},
): Promise<TestingModule> {
  const builder = Test.createTestingModule({
    imports: options.imports ?? [AppModule.forRoot(options.config ?? createTestConfig())],
    providers: options.providers ?? [],
  });
  if (options.geminiGateway !== undefined) {
    builder.overrideProvider(GEMINI_GATEWAY).useValue(options.geminiGateway);
  }
  for (const override of options.overrides ?? []) {
    builder.overrideProvider(override.token).useValue(override.useValue);
  }
  return builder.compile();
}

export interface TestAppOptions extends Omit<TestingModuleOptions, 'imports'> {
  /** Extra controllers (for example test-only routes) mounted next to AppModule. */
  readonly controllers?: Type<unknown>[];
  /** Log destination; defaults to stdout at the config's LOG_LEVEL (silent in tests). */
  readonly logDestination?: DestinationStream;
}

export interface TestApp {
  readonly app: NestExpressApplication;
  readonly config: AppConfig;
  readonly moduleRef: TestingModule;
  /** The Node HTTP server, for Supertest: `request(testApp.server)`. */
  readonly server: Server;
  close(): Promise<void>;
}

/**
 * Builds and initializes the full HTTP app with the same `configureApp` setup as
 * main.ts (CORS, request id, logging, helmet, body limit, pipe, error filter), but
 * without listening on a port. Close it with `testApp.close()`.
 */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const config = options.config ?? createTestConfig();
  @Module({ controllers: options.controllers ?? [] })
  class TestRoutesModule {}

  const moduleRef = await createTestingModule({
    ...options,
    imports: [
      AppModule.forRoot(config, { logDestination: options.logDestination }),
      TestRoutesModule,
    ],
  });
  const app = moduleRef.createNestApplication<NestExpressApplication>(NEST_APP_OPTIONS);
  configureApp(app, config);
  await app.init();
  return {
    app,
    config,
    moduleRef,
    server: app.getHttpServer() as Server,
    close: () => app.close(),
  };
}
