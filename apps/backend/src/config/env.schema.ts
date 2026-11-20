// Backend environment schema and startup invariants (design 3.2.3, 3.9; Req 23.1, 23.2,
// 23.4, 38.9, 38.12).
//
// `validateEnv` is a pure function from a record of strings to a result, so it can be
// unit- and property-tested (Property 36, task 1.6). It never puts an environment value
// into an issue or a warning: each message names the variable and the rule only.
import { DEFAULT_LIMITS, FRONTEND_TIMINGS } from '@sanitarium/contracts';
import { z } from 'zod';

/** Variables whose values must never be logged or shown (design 3.2.3, "Secret"). */
export const SECRET_ENV_KEYS = ['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'GEMINI_API_KEY'] as const;

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export const NODE_ENVS = ['development', 'test', 'production'] as const;
export const DATABASE_DRIVERS = ['neon', 'pg'] as const;

const D = DEFAULT_LIMITS;

/** Positive integer (all limits, timers and counts). Decimal digits only, no sign. */
function positiveInt(name: string, defaultValue: number) {
  return z
    .string({ error: `${name} must be a positive integer` })
    .regex(/^[0-9]+$/, { error: `${name} must be a positive integer` })
    .transform(Number)
    .refine((n) => Number.isSafeInteger(n) && n > 0, {
      error: `${name} must be a positive integer`,
    })
    .default(defaultValue);
}

function databaseUrl(name: string) {
  return z
    .string({ error: `${name} is required` })
    .refine(isPostgresUrl, { error: `${name} must be a postgres:// or postgresql:// URL` });
}

function isPostgresUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'postgresql:' || url.protocol === 'postgres:') && url.hostname !== '';
  } catch {
    return false;
  }
}

const envObject = z.strictObject({
  NODE_ENV: z
    .enum(NODE_ENVS, { error: `NODE_ENV must be one of ${NODE_ENVS.join(', ')}` })
    .default('production'),
  PORT: z
    .string({ error: 'PORT must be an integer from 1 to 65535' })
    .regex(/^[0-9]+$/, { error: 'PORT must be an integer from 1 to 65535' })
    .transform(Number)
    .refine((n) => n >= 1 && n <= 65535, { error: 'PORT must be an integer from 1 to 65535' })
    .default(3001),
  DATABASE_URL: databaseUrl('DATABASE_URL'),
  DATABASE_URL_UNPOOLED: databaseUrl('DATABASE_URL_UNPOOLED'),
  // Runtime driver adapter. `neon` (default, WebSocket to the Neon pooler) everywhere;
  // `pg` (plain TCP via @prisma/adapter-pg) only outside production, for the local
  // Playwright journey against Docker PostgreSQL (task 2.33). Refused in production below.
  DATABASE_DRIVER: z
    .enum(DATABASE_DRIVERS, {
      error: `DATABASE_DRIVER must be one of ${DATABASE_DRIVERS.join(', ')}`,
    })
    .default('neon'),
  FRONTEND_ORIGIN: z.string({ error: 'FRONTEND_ORIGIN is required' }),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/, {
      error: 'GEMINI_MODEL must be 1 to 64 characters of letters, digits, ".", "_" or "-"',
    })
    .default('gemini-2.5-flash'),
  GEMINI_TIMEOUT_MS: positiveInt('GEMINI_TIMEOUT_MS', D.geminiTimeoutMs),
  // Tech rules: Gemini retries are 0. The variable exists (design 3.2.3) but only 0 is valid.
  GEMINI_RETRIES: z
    .literal('0', { error: 'GEMINI_RETRIES must be 0 in P0' })
    .transform(() => 0 as const)
    .default(0),
  GEMINI_MAX_PER_MINUTE: positiveInt('GEMINI_MAX_PER_MINUTE', D.geminiRequestsPerMinute),
  GEMINI_MAX_PER_DAY: positiveInt('GEMINI_MAX_PER_DAY', D.geminiRequestsPerDay),
  GEMINI_MAX_OUTPUT_TOKENS: positiveInt('GEMINI_MAX_OUTPUT_TOKENS', D.geminiMaxOutputTokens),
  EXAM_MAX_MS: positiveInt('EXAM_MAX_MS', D.examMaxMs),
  JOB_MAX_MS: positiveInt('JOB_MAX_MS', D.jobMaxMs),
  EXEC_RESERVE_MS: positiveInt('EXEC_RESERVE_MS', D.execReserveMs),
  FINALIZE_GRACE_MS: positiveInt('FINALIZE_GRACE_MS', D.finalizeGraceMs),
  AUTOPSY_MAX_MS: positiveInt('AUTOPSY_MAX_MS', D.autopsyMaxMs),
  LEASE_TTL_MS: positiveInt('LEASE_TTL_MS', D.leaseTtlMs),
  LEASE_RENEW_INTERVAL_MS: positiveInt('LEASE_RENEW_INTERVAL_MS', D.leaseRenewIntervalMs),
  LEASE_RENEW_TIMEOUT_MS: positiveInt('LEASE_RENEW_TIMEOUT_MS', D.leaseRenewTimeoutMs),
  MAX_CONCURRENT_EXAMINATIONS: positiveInt('MAX_CONCURRENT_EXAMINATIONS', D.examinationSlots),
  MAX_ACTIVE_JOBS: positiveInt('MAX_ACTIVE_JOBS', D.jobSlots),
  SESSION_CREATE_PER_MINUTE: positiveInt('SESSION_CREATE_PER_MINUTE', D.sessionCreationsPerMinute),
  MAX_ACTIVE_SESSIONS: positiveInt('MAX_ACTIVE_SESSIONS', D.maxActiveSessions),
  REQUEST_WINDOW_PER_MINUTE: positiveInt('REQUEST_WINDOW_PER_MINUTE', D.overallRequestsPerMinute),
  RETRY_AFTER_SECONDS: positiveInt('RETRY_AFTER_SECONDS', D.retryAfterCapacitySeconds),
  SESSION_TTL_HOURS: positiveInt('SESSION_TTL_HOURS', 24),
  ACTIVITY_THROTTLE_MS: positiveInt('ACTIVITY_THROTTLE_MS', D.lastActivityThrottleMs),
  CLEANUP_INTERVAL_MS: positiveInt('CLEANUP_INTERVAL_MS', D.cleanupIntervalMs),
  CLEANUP_BATCH: positiveInt('CLEANUP_BATCH', D.cleanupBatchSize),
  EXECUTIONS_PER_SESSION_DAY: positiveInt(
    'EXECUTIONS_PER_SESSION_DAY',
    D.executionsPerSessionPer24h,
  ),
  DB_SIZE_GUARD_MB: positiveInt('DB_SIZE_GUARD_MB', D.databaseSizeGuardBytes / (1024 * 1024)),
  EXTERNAL_TESTING_ENABLED: z
    .enum(['true', 'false'], { error: 'EXTERNAL_TESTING_ENABLED must be "true" or "false"' })
    .default('false')
    // P0 invariant, checked per field so it is reported together with other field errors.
    .refine((v) => v === 'false', { error: 'EXTERNAL_TESTING_ENABLED must be false in P0' })
    .transform(() => false as const),
  LOG_LEVEL: z
    .enum(LOG_LEVELS, { error: `LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}` })
    .default('info'),
});

/** Every variable the schema reads. Other process variables (PATH, ...) are ignored. */
export const ENV_KEYS = Object.keys(envObject.shape) as readonly (keyof typeof envObject.shape)[];

type ParsedEnv = z.output<typeof envObject>;

/** Startup invariants (design 3.9, Req 38.12, tech steering). Messages name variables only. */
const envSchema = envObject.superRefine((env, ctx) => {
  const fail = (variable: keyof ParsedEnv, message: string): void => {
    ctx.addIssue({ code: 'custom', path: [variable], message });
  };

  const originRule = frontendOriginRule(env.FRONTEND_ORIGIN, env.NODE_ENV);
  if (originRule !== null) fail('FRONTEND_ORIGIN', originRule);

  if (env.DATABASE_DRIVER === 'pg' && env.NODE_ENV === 'production') {
    fail('DATABASE_DRIVER', 'DATABASE_DRIVER=pg is allowed only outside production');
  }

  if (!(env.LEASE_RENEW_INTERVAL_MS * 2 < env.LEASE_TTL_MS)) {
    fail('LEASE_RENEW_INTERVAL_MS', 'LEASE_RENEW_INTERVAL_MS must be less than LEASE_TTL_MS / 2');
  }
  if (!(env.JOB_MAX_MS <= env.EXAM_MAX_MS)) {
    fail('JOB_MAX_MS', 'JOB_MAX_MS must be less than or equal to EXAM_MAX_MS');
  }
  if (!(env.EXAM_MAX_MS < env.LEASE_TTL_MS)) {
    fail('EXAM_MAX_MS', 'EXAM_MAX_MS must be less than LEASE_TTL_MS');
  }
  if (!(env.EXAM_MAX_MS + env.FINALIZE_GRACE_MS < env.LEASE_TTL_MS)) {
    fail('FINALIZE_GRACE_MS', 'EXAM_MAX_MS + FINALIZE_GRACE_MS must be less than LEASE_TTL_MS');
  }
  if (!(env.LEASE_RENEW_TIMEOUT_MS < env.LEASE_RENEW_INTERVAL_MS)) {
    fail(
      'LEASE_RENEW_TIMEOUT_MS',
      'LEASE_RENEW_TIMEOUT_MS must be less than LEASE_RENEW_INTERVAL_MS',
    );
  }
  if (!(env.GEMINI_TIMEOUT_MS + env.EXEC_RESERVE_MS < env.EXAM_MAX_MS)) {
    fail('EXEC_RESERVE_MS', 'GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS must be less than EXAM_MAX_MS');
  }
  if (!(env.AUTOPSY_MAX_MS > env.GEMINI_TIMEOUT_MS)) {
    fail('AUTOPSY_MAX_MS', 'AUTOPSY_MAX_MS must be greater than GEMINI_TIMEOUT_MS');
  }
  if (!(env.GEMINI_MAX_PER_DAY >= env.GEMINI_MAX_PER_MINUTE)) {
    fail(
      'GEMINI_MAX_PER_DAY',
      'GEMINI_MAX_PER_DAY must be greater than or equal to GEMINI_MAX_PER_MINUTE',
    );
  }
  // Tech steering: the Frontend Examination timeout (105 s) must stay above EXAM_MAX_MS.
  if (!(env.EXAM_MAX_MS < FRONTEND_TIMINGS.examinationRequestTimeoutMs)) {
    fail(
      'EXAM_MAX_MS',
      `EXAM_MAX_MS must be less than the Frontend Examination timeout (${FRONTEND_TIMINGS.examinationRequestTimeoutMs} ms)`,
    );
  }
});

/** Validated backend configuration. Values of SECRET_ENV_KEYS are secrets. */
export type EnvConfig = Readonly<ParsedEnv>;

export interface EnvIssue {
  /** Name of the variable the rule is about. Never its value. */
  readonly variable: string;
  /** The rule that failed, written without the value. */
  readonly rule: string;
}

export type EnvValidationResult =
  | { readonly ok: true; readonly config: EnvConfig; readonly warnings: readonly EnvIssue[] }
  | { readonly ok: false; readonly issues: readonly EnvIssue[] };

/**
 * Returns `null` if `value` is an exact origin allowed for `nodeEnv`, otherwise the rule
 * it breaks. An exact origin has no path, query, fragment, userinfo or trailing slash and
 * equals its own serialized origin (so default ports and upper case are rejected too).
 */
export function frontendOriginRule(
  value: string,
  nodeEnv: (typeof NODE_ENVS)[number],
): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'FRONTEND_ORIGIN must be an absolute http(s) origin';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return 'FRONTEND_ORIGIN must be an absolute http(s) origin';
  }
  if (url.origin !== value) {
    return 'FRONTEND_ORIGIN must be an exact origin with no path, query or trailing slash';
  }
  if (url.protocol === 'http:' && (nodeEnv === 'production' || url.hostname !== 'localhost')) {
    return 'FRONTEND_ORIGIN must use https (http is allowed only for localhost outside production)';
  }
  return null;
}

/**
 * Validates the backend environment. Pure: reads only the given record, ignores keys it
 * does not know, and treats an empty string as unset (so `GEMINI_API_KEY=` means absent).
 */
export function validateEnv(
  raw: Readonly<Record<string, string | undefined>>,
): EnvValidationResult {
  const input: Record<string, string> = {};
  for (const key of ENV_KEYS) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    if (typeof value === 'string' && value !== '') input[key] = value;
  }

  const parsed = envSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map(toEnvIssue) };
  }
  const config = Object.freeze({ ...parsed.data });
  return { ok: true, config, warnings: poolerWarnings(config) };
}

function toEnvIssue(issue: z.core.$ZodIssue): EnvIssue {
  const variable = typeof issue.path[0] === 'string' ? issue.path[0] : '(environment)';
  // Every custom message above names its variable and never contains a value. Any other
  // message (an unexpected Zod default) is replaced by a generic rule, so no input can
  // leak through it.
  const rule = issue.message.includes(variable) ? issue.message : `${variable} is invalid`;
  return { variable, rule };
}

/**
 * Design 3.9: in production the pooled URL host contains `-pooler` and the unpooled one
 * does not. Warn, not fail, until verified with Neon.
 */
function poolerWarnings(config: EnvConfig): EnvIssue[] {
  if (config.NODE_ENV !== 'production') return [];
  const warnings: EnvIssue[] = [];
  if (!new URL(config.DATABASE_URL).hostname.includes('-pooler')) {
    warnings.push({
      variable: 'DATABASE_URL',
      rule: 'DATABASE_URL host should contain "-pooler" (Neon pooled endpoint)',
    });
  }
  if (new URL(config.DATABASE_URL_UNPOOLED).hostname.includes('-pooler')) {
    warnings.push({
      variable: 'DATABASE_URL_UNPOOLED',
      rule: 'DATABASE_URL_UNPOOLED host should not contain "-pooler" (Neon direct endpoint)',
    });
  }
  return warnings;
}

/** One line per issue, variable names and rules only. */
export function formatEnvIssues(issues: readonly EnvIssue[]): string {
  return issues.map((i) => `- ${i.variable}: ${i.rule}`).join('\n');
}

/** Copy of the config safe to log: secrets become "[REDACTED]" or "[UNSET]". */
export function redactConfig(config: EnvConfig): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  const secrets: readonly string[] = SECRET_ENV_KEYS;
  for (const [key, value] of Object.entries(config)) {
    if (!secrets.includes(key) && value !== undefined) out[key] = value;
  }
  for (const key of SECRET_ENV_KEYS) {
    out[key] = config[key] === undefined ? '[UNSET]' : '[REDACTED]';
  }
  return out;
}
