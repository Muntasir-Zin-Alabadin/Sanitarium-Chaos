// Nest testing module builder for unit and integration tests (design 8.3, Req 32.6).
// Live Gemini is never called in tests: pass a scriptable fake as `geminiGateway`
// and it replaces the gateway provider through Nest DI.
import type { InjectionToken, ModuleMetadata, Provider } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import type { AppConfig } from '../../src/config/app-config';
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
