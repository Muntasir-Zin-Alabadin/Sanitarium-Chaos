// Typed configuration provider for Nest (design 3.2.3, 3.9).
// main.ts validates process.env once, before Nest starts, and passes the frozen config
// to AppModule.forRoot. Inject it with `@Inject(APP_CONFIG) config: AppConfig`.
import { type DynamicModule, Global, Module } from '@nestjs/common';
import { type EnvConfig, type EnvIssue, formatEnvIssues, validateEnv } from './env.schema';

export type AppConfig = EnvConfig;

/** DI token for the validated AppConfig. */
export const APP_CONFIG = Symbol.for('sanitarium.AppConfig');

/** Thrown when the environment breaks the schema. The message names variables only. */
export class ConfigValidationError extends Error {
  constructor(readonly issues: readonly EnvIssue[]) {
    super(`Invalid backend environment:\n${formatEnvIssues(issues)}`);
    this.name = 'ConfigValidationError';
  }
}

export interface LoadedConfig {
  readonly config: AppConfig;
  readonly warnings: readonly EnvIssue[];
}

/** Validates `env` and returns the config, or throws ConfigValidationError. */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): LoadedConfig {
  const result = validateEnv(env);
  if (!result.ok) throw new ConfigValidationError(result.issues);
  return { config: result.config, warnings: result.warnings };
}

@Global()
@Module({})
export class AppConfigModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppConfigModule,
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
  }
}
