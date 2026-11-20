// Valid backend config for tests.
import { type AppConfig, loadConfig } from '../../src/config/app-config';
import { MINIMAL_TEST_ENV } from '../../src/config/test-env.fixture';

export const TEST_ENV = MINIMAL_TEST_ENV;

/**
 * Global limits raised for tests (task 3.7). Property and integration suites create many
 * Sessions and send many requests per minute against one database and one app; the
 * production defaults (10 creations and 120 requests per minute, 200 active Sessions)
 * would reject them. Tests of those limits set them back through `overrides`.
 */
export const TEST_LIMIT_DEFAULTS: Readonly<Record<string, string>> = {
  SESSION_CREATE_PER_MINUTE: '100000',
  MAX_ACTIVE_SESSIONS: '100000',
  REQUEST_WINDOW_PER_MINUTE: '1000000',
};

/**
 * Config from TEST_ENV plus TEST_LIMIT_DEFAULTS plus `overrides`; throws
 * ConfigValidationError if invalid. Logging is silent unless an override sets LOG_LEVEL
 * (tests that inspect logs do).
 */
export function createTestConfig(overrides: Readonly<Record<string, string>> = {}): AppConfig {
  return loadConfig({ LOG_LEVEL: 'silent', ...TEST_ENV, ...TEST_LIMIT_DEFAULTS, ...overrides })
    .config;
}
