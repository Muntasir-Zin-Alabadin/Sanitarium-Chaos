import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { APP_CONFIG, AppConfigModule, ConfigValidationError, loadConfig } from './app-config';
import { MINIMAL_TEST_ENV } from './test-env.fixture';

describe('loadConfig', () => {
  it('returns the validated config', () => {
    const { config, warnings } = loadConfig(MINIMAL_TEST_ENV);
    expect(config.FRONTEND_ORIGIN).toBe('http://localhost:3000');
    expect(warnings).toEqual([]);
  });

  it('throws ConfigValidationError naming the variables, not their values', () => {
    const env = { ...MINIMAL_TEST_ENV, DATABASE_URL: '', EXTERNAL_TESTING_ENABLED: 'true' };
    let caught: unknown;
    try {
      loadConfig(env);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigValidationError);
    const error = caught as ConfigValidationError;
    expect(error.issues.map((i) => i.variable)).toEqual([
      'DATABASE_URL',
      'EXTERNAL_TESTING_ENABLED',
    ]);
    expect(error.message).toContain('DATABASE_URL');
    expect(error.message).not.toContain(MINIMAL_TEST_ENV.DATABASE_URL_UNPOOLED);
  });
});

describe('AppConfigModule', () => {
  it('provides the config globally under APP_CONFIG', async () => {
    const { config } = loadConfig(MINIMAL_TEST_ENV);
    const moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule.forRoot(config)],
    }).compile();
    expect(moduleRef.get(APP_CONFIG)).toBe(config);
    await moduleRef.close();
  });
});
