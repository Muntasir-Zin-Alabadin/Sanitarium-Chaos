import fc from 'fast-check';
import { isAllowedOrigin } from '../http/cors';
import { frontendOriginRule, validateEnv } from './env.schema';

// The oracle below restates the rules of design 3.9 and tech steering ("Startup
// invariants") directly. It does not call any helper of env.schema.ts or cors.ts.

/**
 * Planted in the generated database URLs, origins and malformed values, so a leak of an
 * input into an issue is detectable. (Plain digit strings cannot carry it.)
 */
const MARK = 'zqleakmarkzq';

/** Design 3.2.3 / Appendix D defaults, restated (used when a variable is unset or empty). */
const DEFAULTS = {
  EXAM_MAX_MS: 90_000,
  JOB_MAX_MS: 60_000,
  FINALIZE_GRACE_MS: 5_000,
  EXEC_RESERVE_MS: 15_000,
  LEASE_TTL_MS: 120_000,
  LEASE_RENEW_INTERVAL_MS: 30_000,
  LEASE_RENEW_TIMEOUT_MS: 10_000,
  GEMINI_TIMEOUT_MS: 12_000,
  AUTOPSY_MAX_MS: 15_000,
  GEMINI_MAX_PER_MINUTE: 5,
  GEMINI_MAX_PER_DAY: 100,
  MAX_ACTIVE_JOBS: 2,
  MAX_CONCURRENT_EXAMINATIONS: 2,
  SESSION_CREATE_PER_MINUTE: 10,
} as const;
type NumericVar = keyof typeof DEFAULTS;
const NUMERIC_VARS = Object.keys(DEFAULTS) as NumericVar[];

/** Frontend `POST /examinations` timeout (tech steering): EXAM_MAX_MS must stay below it. */
const FRONTEND_EXAM_TIMEOUT_MS = 105_000;

const NODE_ENVS = ['production', 'development', 'test'] as const;
type NodeEnv = (typeof NODE_ENVS)[number];

const POOLED_DB = `postgresql://ep-${MARK}-pooler.example.neon.tech/db?sslmode=require`;
const DIRECT_DB = `postgresql://ep-${MARK}.example.neon.tech/db?sslmode=require`;
const BAD_DB = `mysql://ep-${MARK}.example.neon.tech/db`;

// ---------- generators ----------

/** Distance to an invariant boundary: mostly on the valid side, sometimes exactly on it or past it. */
const slack = fc.oneof(
  { weight: 14, arbitrary: fc.integer({ min: 1, max: 3 }) },
  { weight: 6, arbitrary: fc.integer({ min: 4, max: 20_000 }) },
  { weight: 3, arbitrary: fc.constant(0) },
  { weight: 1, arbitrary: fc.integer({ min: -3, max: -1 }) },
);

/** Timing values built around the boundaries of each invariant. */
const timingsArb = fc
  .record({
    // Either EXAM_MAX_MS sits near the 105 s Frontend timeout, or it is built up from
    // GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS.
    nearFrontend: fc.oneof({ weight: 3, arbitrary: fc.constant(null) }, slack),
    gemini: fc.integer({ min: 1, max: 40_000 }),
    reserve: fc.integer({ min: 1, max: 30_000 }),
    grace: fc.integer({ min: 1, max: 20_000 }),
    sReserve: slack,
    sJob: slack,
    sTtl: slack,
    sRenew: slack,
    sTimeout: slack,
    sAutopsy: slack,
    perMinute: fc.oneof({ weight: 19, arbitrary: fc.integer({ min: 1, max: 10 }) }, fc.constant(0)),
    sPerDay: slack,
    jobs: fc.oneof({ weight: 19, arbitrary: fc.integer({ min: 1, max: 50 }) }, fc.constant(0)),
    exams: fc.integer({ min: 1, max: 50 }),
    sessions: fc.integer({ min: 1, max: 50 }),
  })
  .map((g): Record<NumericVar, number> => {
    // valid iff gemini + reserve < exam (and exam < 105 s)
    const exam =
      g.nearFrontend === null
        ? g.gemini + g.reserve + g.sReserve
        : FRONTEND_EXAM_TIMEOUT_MS - g.nearFrontend;
    const reserve = g.nearFrontend === null ? g.reserve : exam - g.gemini - g.sReserve;
    const ttl = exam + g.grace + g.sTtl; // valid iff exam + grace < ttl
    const renew = Math.ceil(ttl / 2) - g.sRenew; // valid iff 2 * renew < ttl
    return {
      EXAM_MAX_MS: exam,
      GEMINI_TIMEOUT_MS: g.gemini,
      EXEC_RESERVE_MS: reserve,
      JOB_MAX_MS: exam - g.sJob + 1, // inclusive: valid iff job <= exam (equal when slack is 1)
      FINALIZE_GRACE_MS: g.grace,
      LEASE_TTL_MS: ttl,
      LEASE_RENEW_INTERVAL_MS: renew,
      LEASE_RENEW_TIMEOUT_MS: renew - g.sTimeout, // valid iff timeout < renew
      AUTOPSY_MAX_MS: g.gemini + g.sAutopsy, // valid iff autopsy > gemini
      GEMINI_MAX_PER_MINUTE: g.perMinute,
      GEMINI_MAX_PER_DAY: g.perMinute + g.sPerDay - 1, // inclusive: valid iff day >= minute
      MAX_ACTIVE_JOBS: g.jobs,
      MAX_CONCURRENT_EXAMINATIONS: g.exams,
      SESSION_CREATE_PER_MINUTE: g.sessions,
    };
  });

/** Malformed numeric strings. Most carry the marker; some are plain numeric look-alikes. */
const badNumberArb = fc.constantFrom(
  MARK,
  `7${MARK}`,
  `-${MARK}`,
  ` 5${MARK}`,
  '1.5',
  '1e3',
  '-5',
  '+5',
  '0x10',
  '99999999999999999999',
);

type Presented =
  | { kind: 'value'; raw: string }
  | { kind: 'unset' }
  | { kind: 'empty' }
  | { kind: 'bad'; raw: string };

/** How one numeric variable is written into the env record. */
function present(n: number): fc.Arbitrary<Presented> {
  return fc.oneof(
    { weight: 150, arbitrary: fc.constant<Presented>({ kind: 'value', raw: String(n) }) },
    { weight: 1, arbitrary: fc.constant<Presented>({ kind: 'unset' }) },
    { weight: 1, arbitrary: fc.constant<Presented>({ kind: 'empty' }) },
    { weight: 1, arbitrary: badNumberArb.map((raw): Presented => ({ kind: 'bad', raw })) },
  );
}

const allUnset = Object.fromEntries(
  NUMERIC_VARS.map((k) => [k, { kind: 'unset' } as Presented]),
) as Record<NumericVar, Presented>;

/** Numeric variables: occasionally all unset (defaults only), otherwise boundary-built values. */
const numericEnvArb = fc.oneof(
  { weight: 1, arbitrary: fc.constant(allUnset) },
  {
    weight: 9,
    arbitrary: timingsArb.chain((values) =>
      fc.record(
        Object.fromEntries(NUMERIC_VARS.map((k) => [k, present(values[k])])) as Record<
          NumericVar,
          fc.Arbitrary<Presented>
        >,
      ),
    ),
  },
);

interface OriginCase {
  readonly value: string;
  /** True when the string is a bare, canonical http(s) origin. */
  readonly exact: boolean;
  readonly scheme: 'https' | 'http' | 'other';
  readonly host: string;
}

const labelArb = fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/);

/** FRONTEND_ORIGIN candidates: origins with path, query, fragment, trailing slash, case, port and userinfo variants. */
const originArb: fc.Arbitrary<OriginCase> = fc.oneof(
  {
    weight: 12,
    arbitrary: fc
      .record({
        scheme: fc.oneof(
          { weight: 3, arbitrary: fc.constant('https' as const) },
          fc.constant('http' as const),
        ),
        host: fc.oneof(
          fc.constant('localhost'),
          labelArb.map((l) => `${l}.${MARK}.example`),
          labelArb.map((l) => `${MARK}-${l}.onrender.com`),
        ),
        upperAt: fc.oneof({ weight: 7, arbitrary: fc.constant(null) }, fc.nat({ max: 40 })),
        port: fc.oneof(
          { weight: 8, arbitrary: fc.constant<'none' | 'default' | number>('none') },
          { weight: 1, arbitrary: fc.constant<'none' | 'default' | number>('default') },
          {
            weight: 2,
            arbitrary: fc
              .integer({ min: 1, max: 65_535 })
              .filter((p) => p !== 80 && p !== 443)
              .map((p): 'none' | 'default' | number => p),
          },
        ),
        userinfo: fc.oneof({ weight: 19, arbitrary: fc.constant(false) }, fc.constant(true)),
        suffix: fc.oneof(
          { weight: 5, arbitrary: fc.constant('') },
          fc.constantFrom('/', '/app', `/${MARK}`, '?x=1', `?${MARK}=1`, '#frag', `/#${MARK}`),
        ),
      })
      .map((p): OriginCase => {
        let host = p.host;
        if (p.upperAt !== null) {
          const i = p.upperAt % host.length;
          host = host.slice(0, i) + host.charAt(i).toUpperCase() + host.slice(i + 1);
        }
        const defaultPort = p.scheme === 'https' ? 443 : 80;
        const portText = p.port === 'none' ? '' : `:${p.port === 'default' ? defaultPort : p.port}`;
        const value = `${p.scheme}://${p.userinfo ? `${MARK}@` : ''}${host}${portText}${p.suffix}`;
        const exact =
          !p.userinfo && p.suffix === '' && p.port !== 'default' && host === host.toLowerCase();
        return { value, exact, scheme: p.scheme, host };
      }),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(MARK, `ftp://${MARK}.example`, `${MARK}.example`, 'null', `https://${MARK}`)
      .map((value): OriginCase => {
        // `https://<label>` with no dot is still a valid origin.
        const exact = value === `https://${MARK}`;
        return { value, exact, scheme: exact ? 'https' : 'other', host: exact ? MARK : '' };
      }),
  },
);

/** Request `Origin` headers: the configured origin and near misses of it. */
function requestOriginArb(configured: string): fc.Arbitrary<string | undefined> {
  return fc.oneof(
    { weight: 2, arbitrary: fc.constant(`${configured}`) },
    {
      weight: 2,
      arbitrary: fc.constantFrom(
        undefined,
        '',
        'null',
        `${configured}/`,
        `${configured}/app`,
        `${configured}?x=1`,
        `${configured}:443`,
        `${configured}.evil.example`,
        ` ${configured}`,
        configured.toUpperCase(),
        configured.replace('https://', 'http://'),
        configured.replace('http://', 'https://'),
        configured.replace('://', '://evil-'),
        configured.slice(0, -1),
      ),
    },
    fc.string({ maxLength: 40 }),
  );
}

// ---------- oracle ----------

/** A positive integer written as decimal digits only. */
function positiveInt(raw: string): number | null {
  if (!/^[0-9]+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function resolveNumbers(env: Record<NumericVar, Presented>): Record<NumericVar, number> | null {
  const out = {} as Record<NumericVar, number>;
  for (const k of NUMERIC_VARS) {
    const p = env[k];
    if (p.kind === 'unset' || p.kind === 'empty') {
      out[k] = DEFAULTS[k];
      continue;
    }
    const n = positiveInt(p.raw);
    if (n === null) return null;
    out[k] = n;
  }
  return out;
}

function invariantsHold(v: Record<NumericVar, number>): boolean {
  return (
    v.LEASE_RENEW_INTERVAL_MS < v.LEASE_TTL_MS / 2 &&
    v.JOB_MAX_MS <= v.EXAM_MAX_MS &&
    v.EXAM_MAX_MS < v.LEASE_TTL_MS &&
    v.EXAM_MAX_MS + v.FINALIZE_GRACE_MS < v.LEASE_TTL_MS &&
    v.LEASE_RENEW_TIMEOUT_MS < v.LEASE_RENEW_INTERVAL_MS &&
    v.GEMINI_TIMEOUT_MS + v.EXEC_RESERVE_MS < v.EXAM_MAX_MS &&
    v.AUTOPSY_MAX_MS > v.GEMINI_TIMEOUT_MS &&
    v.GEMINI_MAX_PER_MINUTE >= 1 &&
    v.GEMINI_MAX_PER_DAY >= v.GEMINI_MAX_PER_MINUTE &&
    v.EXAM_MAX_MS < FRONTEND_EXAM_TIMEOUT_MS
  );
}

/** Design 3.9: bare origin; https unless NODE_ENV is not production and the host is localhost. */
function originAllowed(o: OriginCase, nodeEnv: NodeEnv): boolean {
  if (!o.exact) return false;
  if (o.scheme === 'https') return true;
  return o.scheme === 'http' && o.host === 'localhost' && nodeEnv !== 'production';
}

// ---------- property ----------

const caseArb = fc
  .record({
    numbers: numericEnvArb,
    nodeEnv: fc.option(fc.constantFrom(...NODE_ENVS), { freq: 4 }),
    origin: originArb,
    externalTesting: fc.oneof(
      { weight: 9, arbitrary: fc.constantFrom(undefined, 'false', '') },
      fc.constantFrom('true', MARK),
    ),
    pooled: fc.oneof({ weight: 19, arbitrary: fc.constant(POOLED_DB) }, fc.constant(BAD_DB)),
    direct: fc.oneof(
      { weight: 18, arbitrary: fc.constant(DIRECT_DB) },
      fc.constant(POOLED_DB),
      fc.constant(BAD_DB),
    ),
  })
  .chain((c) => fc.tuple(fc.constant(c), requestOriginArb(c.origin.value)));

describe('Property 36', () => {
  // Feature: sanitarium-chaos, Property 36: Environment invariants and CORS matching are exact
  // **Validates: Requirements 23.3, 23.4, 38.9, 38.12**
  it('accepts an env exactly when every invariant holds, and allows CORS only for the exact FRONTEND_ORIGIN', () => {
    fc.assert(
      fc.property(caseArb, ([c, requestOrigin]) => {
        const raw: Record<string, string | undefined> = {
          DATABASE_URL: c.pooled,
          DATABASE_URL_UNPOOLED: c.direct,
          FRONTEND_ORIGIN: c.origin.value,
        };
        if (c.nodeEnv !== null) raw.NODE_ENV = c.nodeEnv;
        if (c.externalTesting !== undefined) raw.EXTERNAL_TESTING_ENABLED = c.externalTesting;
        for (const k of NUMERIC_VARS) {
          const p = c.numbers[k];
          if (p.kind === 'value' || p.kind === 'bad') raw[k] = p.raw;
          else if (p.kind === 'empty') raw[k] = '';
        }

        // Oracle.
        const nodeEnv: NodeEnv = c.nodeEnv ?? 'production';
        const numbers = resolveNumbers(c.numbers);
        const expectedOk =
          numbers !== null &&
          invariantsHold(numbers) &&
          originAllowed(c.origin, nodeEnv) &&
          c.pooled.startsWith('postgresql://') &&
          c.direct.startsWith('postgresql://') &&
          (c.externalTesting === undefined ||
            c.externalTesting === '' ||
            c.externalTesting === 'false');

        const result = validateEnv(raw);
        expect(result.ok).toBe(expectedOk);
        if (result.ok && numbers !== null) {
          for (const k of NUMERIC_VARS) expect(result.config[k]).toBe(numbers[k]);
        }

        // No generated value ever appears in an issue or warning.
        const reported = JSON.stringify(result.ok ? result.warnings : result.issues);
        expect(reported.toLowerCase()).not.toContain(MARK);

        // The origin rule on its own agrees with the oracle and never echoes the value.
        const rule = frontendOriginRule(c.origin.value, nodeEnv);
        expect(rule === null).toBe(originAllowed(c.origin, nodeEnv));
        expect((rule ?? '').toLowerCase()).not.toContain(MARK);

        // CORS: allowed only for the exact configured string.
        expect(isAllowedOrigin(requestOrigin, c.origin.value)).toBe(
          requestOrigin === c.origin.value,
        );
      }),
    );
  });
});
