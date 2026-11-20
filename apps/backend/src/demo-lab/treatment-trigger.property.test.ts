// Property 13 (design section 6): treatment changes only the trigger condition.
//
// The oracle restates design 3.5.6 directly (trigger predicates, the rules that run before
// the primary rule, the untreated and treated bodies). It does not call the engine's
// helpers or read the seeds' rule lists.
import fc from 'fast-check';

import { SeedRegistry, type Seed } from './seed-registry';
import { simulate } from './sim-engine';

const registry = new SeedRegistry();

interface Oracle {
  readonly seed: Seed;
  /** Fields a payload must carry to reach the primary rule (required rules before it). */
  readonly requiredBefore: readonly string[];
  readonly trigger: (p: Record<string, unknown>) => boolean;
  /** Profile only: untreated known-role path (S1 echo). */
  readonly passThrough: (p: Record<string, unknown>) => boolean;
  readonly vulnerabilityId: string;
  readonly untreatedBody: unknown;
  readonly untreatedStackFirstLine: (p: Record<string, unknown>) => string;
  readonly treatedBody: unknown;
  /** Fields the generator mutates. */
  readonly fields: readonly string[];
}

const has = (p: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(p, k);
const present = (p: Record<string, unknown>, k: string) => has(p, k) && p[k] !== undefined;
const PRIVILEGED = ['role', 'isAdmin', 'isVerified', 'permissions'];
const KNOWN_ROLES = ['viewer', 'editor', 'admin'];

const ORACLES: readonly Oracle[] = [
  {
    seed: registry.get('AUTH_LOGIN'),
    requiredBefore: ['username', 'password'],
    trigger: (p) => has(p, 'password') && p.password === null,
    passThrough: () => false,
    vulnerabilityId: 'AUTH-NULL-PASSWORD',
    untreatedBody: {
      error: 'INTERNAL_ERROR',
      message: 'Unhandled exception in LoginService.login',
    },
    untreatedStackFirstLine: () => "TypeError: Cannot read properties of null (reading 'length')",
    treatedBody: {
      error: 'VALIDATION_FAILED',
      details: [{ field: 'password', message: 'password must be a non-empty string' }],
    },
    fields: ['username', 'password', 'rememberDays', 'role', 'isAdmin'],
  },
  {
    seed: registry.get('LEDGER_TRANSFER'),
    requiredBefore: ['fromAccount', 'toAccount', 'amount', 'currency'],
    trigger: (p) => has(p, 'amount') && typeof p.amount === 'number' && p.amount < 0,
    passThrough: () => false,
    vulnerabilityId: 'LEDGER-NEGATIVE-AMOUNT',
    untreatedBody: {
      error: 'INTERNAL_ERROR',
      message: 'Unhandled exception in TransferService.transfer',
    },
    untreatedStackFirstLine: (p) =>
      `RangeError: Ledger invariant violated: debit must be positive (got ${String(p.amount)})`,
    treatedBody: {
      error: 'VALIDATION_FAILED',
      details: [{ field: 'amount', message: 'amount must be greater than 0' }],
    },
    fields: ['fromAccount', 'toAccount', 'amount', 'currency', 'memo', 'fee'],
  },
  {
    seed: registry.get('PROFILE_UPDATE'),
    requiredBefore: ['displayName'],
    trigger: (p) => PRIVILEGED.some((k) => has(p, k)),
    passThrough: (p) => {
      const keys = PRIVILEGED.filter((k) => has(p, k));
      return (
        keys.length === 1 &&
        keys[0] === 'role' &&
        typeof p.role === 'string' &&
        KNOWN_ROLES.includes(p.role)
      );
    },
    vulnerabilityId: 'PROFILE-PRIVILEGED-KEY',
    untreatedBody: {
      error: 'INTERNAL_ERROR',
      message: 'Unhandled exception in ProfileService.update',
    },
    untreatedStackFirstLine: () =>
      "TypeError: Cannot read properties of undefined (reading 'permissions')",
    treatedBody: {
      error: 'VALIDATION_FAILED',
      details: [{ field: 'role', message: 'role is not an updatable property' }],
    },
    fields: ['displayName', 'bio', 'notifications', 'itemsPerPage', 'preferences', ...PRIVILEGED],
  },
];

/** Design 3.5.6: bodyObject, then maxBodyBytes 1024, then the required rules, then primary. */
function reachesPrimary(o: Oracle, payload: unknown): payload is Record<string, unknown> {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return false;
  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > 1024) return false;
  const p = payload as Record<string, unknown>;
  return o.requiredBefore.every((k) => present(p, k));
}

// ---------- generators ----------

const valueArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(null),
  fc.integer({ min: -1000, max: 1000 }),
  fc.double({ noNaN: true, noDefaultInfinity: true, min: -1e6, max: 1e6 }),
  fc.constantFrom('viewer', 'editor', 'admin', 'superadmin', 'SYN-ACC-1234', 'demo_nurse'),
  fc.string({ maxLength: 30 }),
  fc.boolean(),
  fc.jsonValue({ maxDepth: 2 }),
  fc.integer({ min: 900, max: 1200 }).map((n) => 'x'.repeat(n)), // around the 1024-byte limit
);

type Mutation =
  | { op: 'delete'; key: string }
  | { op: 'set'; key: string; value: unknown }
  | { op: 'trigger'; value: unknown };

function mutationArb(o: Oracle): fc.Arbitrary<Mutation> {
  const keyArb = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...o.fields) },
    { weight: 1, arbitrary: fc.constant('__proto__') },
    { weight: 1, arbitrary: fc.string({ minLength: 1, maxLength: 8 }) },
  );
  return fc.oneof(
    { weight: 2, arbitrary: keyArb.map((key): Mutation => ({ op: 'delete', key })) },
    {
      weight: 5,
      arbitrary: fc
        .tuple(keyArb, valueArb)
        .map(([key, value]): Mutation => ({ op: 'set', key, value })),
    },
    { weight: 3, arbitrary: valueArb.map((value): Mutation => ({ op: 'trigger', value })) },
  );
}

/** Sets the seed's trigger condition (with a random value where the predicate allows one). */
function applyTrigger(o: Oracle, entries: Map<string, unknown>, value: unknown): void {
  switch (o.vulnerabilityId) {
    case 'AUTH-NULL-PASSWORD':
      entries.set('password', null);
      return;
    case 'LEDGER-NEGATIVE-AMOUNT':
      entries.set('amount', typeof value === 'number' && value < 0 ? value : -500);
      return;
    default: {
      const key = PRIVILEGED[Math.abs(JSON.stringify(value ?? null).length) % PRIVILEGED.length]!;
      entries.set(key, value);
    }
  }
}

function payloadArb(o: Oracle): fc.Arbitrary<unknown> {
  const starts = [o.seed.baselinePayload, ...Object.values(o.seed.fallbackPayloads)];
  const objectArb = fc
    .tuple(fc.constantFrom(...starts), fc.array(mutationArb(o), { maxLength: 4 }))
    .map(([start, mutations]) => {
      const entries = new Map<string, unknown>(Object.entries(structuredClone(start)));
      for (const m of mutations) {
        if (m.op === 'delete') entries.delete(m.key);
        else if (m.op === 'set') entries.set(m.key, m.value);
        else applyTrigger(o, entries, m.value);
      }
      // Object.fromEntries defines `__proto__` as an own key, like JSON.parse.
      return Object.fromEntries(entries) as unknown;
    });
  return fc.oneof({ weight: 19, arbitrary: objectArb }, { weight: 1, arbitrary: fc.jsonValue() });
}

const caseArb = fc.constantFrom(...ORACLES).chain((o) => fc.tuple(fc.constant(o), payloadArb(o)));

// ---------- property ----------

describe('Property 13', () => {
  // Feature: sanitarium-chaos, Property 13: Treatment affects only the trigger condition
  // **Validates: Requirements 5.9, 12.10, 17.3, 17.11, 18.2**
  it('gives equal results in both states unless the trigger reaches the primary rule', () => {
    let triggered = 0;
    fc.assert(
      fc.property(caseArb, ([o, payload]) => {
        const snapshot = JSON.stringify(payload);
        const vulnerable = simulate(o.seed, payload, 'VULNERABLE');
        const treated = simulate(o.seed, payload, 'TREATED');
        expect(JSON.stringify(payload)).toBe(snapshot);

        if (!reachesPrimary(o, payload) || !o.trigger(payload)) {
          // Outside the trigger condition: Treatment_State makes no difference (Req 5.9).
          expect(treated).toEqual(vulnerable);
          expect(vulnerable.matchedVulnerabilityId).toBeNull();
          return;
        }

        triggered += 1;
        // Treated: the seed's treated 400 for every payload in the trigger set.
        expect(treated).toEqual({
          status: 400,
          body: o.treatedBody,
          flatline: false,
          stackTrace: null,
          matchedVulnerabilityId: o.vulnerabilityId,
        });

        // Untreated: the Flatline, or the S1 echo path for a known Profile role.
        expect(vulnerable.matchedVulnerabilityId).toBe(o.vulnerabilityId);
        if (o.passThrough(payload)) {
          expect(vulnerable.flatline).toBe(false);
          expect(vulnerable.status).toBeLessThan(500);
          if (vulnerable.status === 200) {
            expect((vulnerable.body.profile as Record<string, unknown>).role).toBe(payload.role);
          }
        } else {
          expect(vulnerable.status).toBe(500);
          expect(vulnerable.flatline).toBe(true);
          expect(vulnerable.body).toEqual(o.untreatedBody);
          expect(vulnerable.stackTrace?.split('\n')[0]).toBe(o.untreatedStackFirstLine(payload));
        }

        // A state change changes the next result.
        expect(treated).not.toEqual(vulnerable);
      }),
    );
    // Guard against a vacuous pass: the generator must reach the trigger branch often.
    expect(triggered).toBeGreaterThanOrEqual(10);
  });
});
