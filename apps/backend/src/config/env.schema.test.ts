import { DEFAULT_LIMITS } from '@sanitarium/contracts';
import {
  ENV_KEYS,
  type EnvValidationResult,
  formatEnvIssues,
  frontendOriginRule,
  redactConfig,
  validateEnv,
} from './env.schema';
import { MINIMAL_TEST_ENV } from './test-env.fixture';

// Distinctive values so a leak into issues, warnings or redacted output is detectable.
// No `user:pass@` userinfo (gitleaks rule).
const SECRET_DB =
  'postgresql://ep-secretmarker-pooler.example.neon.tech/db?sslmode=require&connect_timeout=15';
const SECRET_DB_DIRECT =
  'postgresql://ep-secretmarker.example.neon.tech/db?sslmode=require&connect_timeout=15';
const SECRET_KEY = 'gemini-test-secret-marker';

const PROD_ENV: Record<string, string> = {
  NODE_ENV: 'production',
  DATABASE_URL: SECRET_DB,
  DATABASE_URL_UNPOOLED: SECRET_DB_DIRECT,
  FRONTEND_ORIGIN: 'https://sanitarium-web.onrender.com',
};

function withoutKey(env: Record<string, string>, key: string): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([k]) => k !== key));
}

function issuesOf(result: EnvValidationResult): string[] {
  if (result.ok) throw new Error('expected validation to fail');
  return result.issues.map((i) => i.variable);
}

function okConfig(result: EnvValidationResult) {
  if (!result.ok) throw new Error(`expected success:\n${formatEnvIssues(result.issues)}`);
  return result.config;
}

describe('validateEnv', () => {
  it('accepts the minimal production env and applies the design 3.2.3 defaults', () => {
    const result = validateEnv(PROD_ENV);
    const config = okConfig(result);
    expect(result.ok && result.warnings).toEqual([]);
    expect(config).toMatchObject({
      NODE_ENV: 'production',
      PORT: 3001,
      GEMINI_MODEL: 'gemini-2.5-flash',
      GEMINI_TIMEOUT_MS: DEFAULT_LIMITS.geminiTimeoutMs,
      GEMINI_RETRIES: 0,
      GEMINI_MAX_PER_MINUTE: 5,
      GEMINI_MAX_PER_DAY: 100,
      GEMINI_MAX_OUTPUT_TOKENS: 2048,
      EXAM_MAX_MS: 90_000,
      JOB_MAX_MS: 60_000,
      EXEC_RESERVE_MS: 15_000,
      FINALIZE_GRACE_MS: 5_000,
      AUTOPSY_MAX_MS: 15_000,
      LEASE_TTL_MS: 120_000,
      LEASE_RENEW_INTERVAL_MS: 30_000,
      LEASE_RENEW_TIMEOUT_MS: 10_000,
      MAX_CONCURRENT_EXAMINATIONS: 2,
      MAX_ACTIVE_JOBS: 2,
      SESSION_CREATE_PER_MINUTE: 10,
      MAX_ACTIVE_SESSIONS: 200,
      REQUEST_WINDOW_PER_MINUTE: 120,
      RETRY_AFTER_SECONDS: 30,
      SESSION_TTL_HOURS: 24,
      ACTIVITY_THROTTLE_MS: 300_000,
      CLEANUP_INTERVAL_MS: 3_600_000,
      CLEANUP_BATCH: 100,
      EXECUTIONS_PER_SESSION_DAY: 300,
      DB_SIZE_GUARD_MB: 800,
      EXTERNAL_TESTING_ENABLED: false,
      LOG_LEVEL: 'info',
    });
    expect(config.GEMINI_API_KEY).toBeUndefined();
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('defaults NODE_ENV to production', () => {
    const rest = withoutKey(PROD_ENV, 'NODE_ENV');
    expect(okConfig(validateEnv(rest)).NODE_ENV).toBe('production');
  });

  it('keeps the connect_timeout query on both database URLs', () => {
    const config = okConfig(validateEnv(PROD_ENV));
    expect(config.DATABASE_URL).toBe(SECRET_DB);
    expect(config.DATABASE_URL_UNPOOLED).toBe(SECRET_DB_DIRECT);
  });

  it('accepts the .env.example values', () => {
    const config = okConfig(
      validateEnv({
        ...MINIMAL_TEST_ENV,
        NODE_ENV: 'development',
        PORT: '3001',
        GEMINI_API_KEY: '',
        EXTERNAL_TESTING_ENABLED: 'false',
      }),
    );
    expect(config.GEMINI_API_KEY).toBeUndefined();
  });

  it('starts without GEMINI_API_KEY and keeps it when set', () => {
    expect(okConfig(validateEnv(PROD_ENV)).GEMINI_API_KEY).toBeUndefined();
    expect(okConfig(validateEnv({ ...PROD_ENV, GEMINI_API_KEY: SECRET_KEY })).GEMINI_API_KEY).toBe(
      SECRET_KEY,
    );
  });

  it.each(['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'FRONTEND_ORIGIN'])(
    'fails when the required variable %s is missing or empty',
    (name) => {
      const missing = withoutKey(PROD_ENV, name);
      expect(issuesOf(validateEnv(missing))).toEqual([name]);
      expect(issuesOf(validateEnv({ ...PROD_ENV, [name]: '' }))).toEqual([name]);
    },
  );

  it('rejects a database URL that is not postgres', () => {
    expect(issuesOf(validateEnv({ ...PROD_ENV, DATABASE_URL: 'https://example.com/db' }))).toEqual([
      'DATABASE_URL',
    ]);
  });

  it('ignores unknown variables such as PATH', () => {
    expect(validateEnv({ ...PROD_ENV, PATH: '/usr/bin', EGRESS_ALLOWLIST: 'x' }).ok).toBe(true);
  });

  it.each([
    ['0', 'zero'],
    ['-5', 'negative'],
    ['1.5', 'fractional'],
    ['abc', 'not a number'],
    ['1e3', 'exponent'],
    ['99999999999999999999', 'unsafe integer'],
  ])('rejects %s (%s) for a limit', (value) => {
    expect(issuesOf(validateEnv({ ...PROD_ENV, MAX_ACTIVE_JOBS: value }))).toEqual([
      'MAX_ACTIVE_JOBS',
    ]);
  });

  it('rejects an out-of-range PORT and a non-zero GEMINI_RETRIES', () => {
    expect(issuesOf(validateEnv({ ...PROD_ENV, PORT: '70000' }))).toEqual(['PORT']);
    expect(issuesOf(validateEnv({ ...PROD_ENV, GEMINI_RETRIES: '1' }))).toEqual(['GEMINI_RETRIES']);
  });

  it('rejects unknown NODE_ENV and LOG_LEVEL values', () => {
    expect(issuesOf(validateEnv({ ...PROD_ENV, NODE_ENV: 'staging', LOG_LEVEL: 'loud' }))).toEqual([
      'NODE_ENV',
      'LOG_LEVEL',
    ]);
  });

  it('defaults DATABASE_DRIVER to neon and allows pg only outside production', () => {
    expect(okConfig(validateEnv(PROD_ENV)).DATABASE_DRIVER).toBe('neon');
    expect(issuesOf(validateEnv({ ...PROD_ENV, DATABASE_DRIVER: 'pg' }))).toEqual([
      'DATABASE_DRIVER',
    ]);
    expect(issuesOf(validateEnv({ ...PROD_ENV, DATABASE_DRIVER: 'mysql' }))).toEqual([
      'DATABASE_DRIVER',
    ]);
    const local = { ...MINIMAL_TEST_ENV, NODE_ENV: 'development', DATABASE_DRIVER: 'pg' };
    expect(okConfig(validateEnv(local)).DATABASE_DRIVER).toBe('pg');
    expect(okConfig(validateEnv({ ...local, NODE_ENV: 'test' })).DATABASE_DRIVER).toBe('pg');
  });

  it('refuses EXTERNAL_TESTING_ENABLED=true in P0', () => {
    expect(issuesOf(validateEnv({ ...PROD_ENV, EXTERNAL_TESTING_ENABLED: 'true' }))).toEqual([
      'EXTERNAL_TESTING_ENABLED',
    ]);
    expect(issuesOf(validateEnv({ ...PROD_ENV, EXTERNAL_TESTING_ENABLED: 'yes' }))).toEqual([
      'EXTERNAL_TESTING_ENABLED',
    ]);
  });

  describe('timing and limit invariants', () => {
    it.each<[string, Record<string, string>, string]>([
      ['renewal interval < TTL/2', { LEASE_RENEW_INTERVAL_MS: '60000' }, 'LEASE_RENEW_INTERVAL_MS'],
      ['JOB_MAX_MS <= EXAM_MAX_MS', { JOB_MAX_MS: '90001' }, 'JOB_MAX_MS'],
      [
        'EXAM_MAX_MS + FINALIZE_GRACE_MS < TTL',
        { FINALIZE_GRACE_MS: '30000' },
        'FINALIZE_GRACE_MS',
      ],
      [
        'renewal timeout < renewal interval',
        { LEASE_RENEW_TIMEOUT_MS: '30000' },
        'LEASE_RENEW_TIMEOUT_MS',
      ],
      [
        'GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS < EXAM_MAX_MS',
        { EXEC_RESERVE_MS: '78000' },
        'EXEC_RESERVE_MS',
      ],
      ['AUTOPSY_MAX_MS > GEMINI_TIMEOUT_MS', { AUTOPSY_MAX_MS: '12000' }, 'AUTOPSY_MAX_MS'],
      [
        'GEMINI_MAX_PER_DAY >= GEMINI_MAX_PER_MINUTE',
        { GEMINI_MAX_PER_MINUTE: '101' },
        'GEMINI_MAX_PER_DAY',
      ],
      [
        'EXAM_MAX_MS below the 105 s Frontend timeout',
        { EXAM_MAX_MS: '105000', LEASE_TTL_MS: '200000', LEASE_RENEW_INTERVAL_MS: '30000' },
        'EXAM_MAX_MS',
      ],
    ])('enforces %s', (_rule, overrides, variable) => {
      expect(issuesOf(validateEnv({ ...PROD_ENV, ...overrides }))).toEqual([variable]);
    });

    it('enforces EXAM_MAX_MS < LEASE_TTL_MS', () => {
      const vars = issuesOf(
        validateEnv({ ...PROD_ENV, LEASE_TTL_MS: '90000', LEASE_RENEW_INTERVAL_MS: '20000' }),
      );
      expect(vars).toContain('EXAM_MAX_MS');
    });

    it('accepts values exactly at the inclusive bound JOB_MAX_MS = EXAM_MAX_MS', () => {
      expect(validateEnv({ ...PROD_ENV, JOB_MAX_MS: '90000' }).ok).toBe(true);
    });

    it('rejects values exactly at the strict bounds', () => {
      // 2 * 60000 = TTL: not strictly less than TTL/2.
      expect(validateEnv({ ...PROD_ENV, LEASE_RENEW_INTERVAL_MS: '60000' }).ok).toBe(false);
      // 90000 + 30000 = TTL.
      expect(validateEnv({ ...PROD_ENV, FINALIZE_GRACE_MS: '30000' }).ok).toBe(false);
      // 12000 + 78000 = EXAM_MAX_MS.
      expect(validateEnv({ ...PROD_ENV, EXEC_RESERVE_MS: '78000' }).ok).toBe(false);
    });
  });

  it('warns (does not fail) in production when the pooled host lacks -pooler', () => {
    const result = validateEnv({
      ...PROD_ENV,
      DATABASE_URL: SECRET_DB_DIRECT,
      DATABASE_URL_UNPOOLED: SECRET_DB,
    });
    expect(result.ok).toBe(true);
    expect(result.ok && result.warnings.map((w) => w.variable)).toEqual([
      'DATABASE_URL',
      'DATABASE_URL_UNPOOLED',
    ]);
  });

  it('never puts secret values into issues, warnings or the formatted error', () => {
    const results = [
      validateEnv({
        ...PROD_ENV,
        GEMINI_API_KEY: SECRET_KEY,
        MAX_ACTIVE_JOBS: '0',
        FRONTEND_ORIGIN: 'x',
      }),
      validateEnv({ ...PROD_ENV, DATABASE_URL: 'mysql://ep-secretmarker/db' }),
      validateEnv({
        ...PROD_ENV,
        DATABASE_URL: SECRET_DB_DIRECT,
        DATABASE_URL_UNPOOLED: SECRET_DB,
      }),
      validateEnv({ ...PROD_ENV, GEMINI_MODEL: 'secretmarker/../x', NODE_ENV: 'secretmarker' }),
    ];
    for (const result of results) {
      const text = JSON.stringify(result.ok ? result.warnings : result.issues);
      expect(text).not.toContain('secretmarker');
      expect(text).not.toContain(SECRET_KEY);
      if (!result.ok) expect(formatEnvIssues(result.issues)).not.toContain('secretmarker');
    }
  });

  it('reads only own known keys', () => {
    expect(ENV_KEYS).toContain('DATABASE_URL');
    const inherited = Object.create({ DATABASE_URL: SECRET_DB }) as Record<string, string>;
    Object.assign(inherited, {
      DATABASE_URL_UNPOOLED: SECRET_DB_DIRECT,
      FRONTEND_ORIGIN: PROD_ENV.FRONTEND_ORIGIN,
    });
    expect(issuesOf(validateEnv(inherited))).toEqual(['DATABASE_URL']);
  });
});

describe('frontendOriginRule', () => {
  it.each([
    ['https://sanitarium-web.onrender.com', 'production'],
    ['https://example.com:8443', 'production'],
    ['http://localhost:3000', 'development'],
    ['http://localhost:3000', 'test'],
  ] as const)('accepts %s in %s', (origin, nodeEnv) => {
    expect(frontendOriginRule(origin, nodeEnv)).toBeNull();
  });

  it.each([
    ['https://sanitarium-web.onrender.com/', 'production', 'trailing slash'],
    ['https://sanitarium-web.onrender.com/app', 'production', 'path'],
    ['https://sanitarium-web.onrender.com?x=1', 'production', 'query'],
    ['https://sanitarium-web.onrender.com#x', 'production', 'fragment'],
    ['https://user@sanitarium-web.onrender.com', 'production', 'userinfo'],
    ['https://Sanitarium-Web.onrender.com', 'production', 'not normalized'],
    ['https://example.com:443', 'production', 'default port'],
    ['http://sanitarium-web.onrender.com', 'production', 'http in production'],
    ['http://localhost:3000', 'production', 'http localhost in production'],
    ['http://example.com', 'development', 'http on a non-localhost host'],
    ['ftp://example.com', 'development', 'not http(s)'],
    ['sanitarium-web.onrender.com', 'production', 'not absolute'],
    ['null', 'production', 'opaque origin'],
  ] as const)('rejects %s in %s (%s)', (origin, nodeEnv, _reason) => {
    void _reason;
    expect(frontendOriginRule(origin, nodeEnv)).toMatch(/^FRONTEND_ORIGIN /);
  });
});

describe('redactConfig', () => {
  it('masks every secret and keeps other values', () => {
    const config = okConfig(validateEnv({ ...PROD_ENV, GEMINI_API_KEY: SECRET_KEY }));
    const dump = redactConfig(config);
    expect(dump).toMatchObject({
      DATABASE_URL: '[REDACTED]',
      DATABASE_URL_UNPOOLED: '[REDACTED]',
      GEMINI_API_KEY: '[REDACTED]',
      FRONTEND_ORIGIN: PROD_ENV.FRONTEND_ORIGIN,
      EXAM_MAX_MS: 90_000,
    });
    expect(JSON.stringify(dump)).not.toContain('secretmarker');
    expect(JSON.stringify(dump)).not.toContain(SECRET_KEY);
  });

  it('marks an absent Gemini key as unset', () => {
    expect(redactConfig(okConfig(validateEnv(PROD_ENV))).GEMINI_API_KEY).toBe('[UNSET]');
  });
});
