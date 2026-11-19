// Valid backend config for tests.
import { type AppConfig, loadConfig } from '../../src/config/app-config';
import { MINIMAL_TEST_ENV } from '../../src/config/test-env.fixture';

export const TEST_ENV = MINIMAL_TEST_ENV;

/**
 * Config from TEST_ENV plus `overrides`; throws ConfigValidationError if invalid.
 * Logging is silent unless an override sets LOG_LEVEL (tests that inspect logs do).
 */
export function createTestConfig(overrides: Readonly<Record<string, string>> = {}): AppConfig {
  return loadConfig({ LOG_LEVEL: 'silent', ...TEST_ENV, ...overrides }).config;
}
