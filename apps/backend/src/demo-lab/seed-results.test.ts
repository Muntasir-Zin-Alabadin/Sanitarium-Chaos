// Table-driven seed results (task 2.5; design 3.5.6; Req 5.7, 5.9, 7.4, 17.11, 18.11).
//
// The tables restate design 3.5.6 directly: 27 category payloads (3 Patients x 9
// categories), each simulated in VULNERABLE and TREATED. Only the primary row changes.
//
// Classes: `cls` holds the design class of each row. The file asserts both the evidence the
// class depends on (status, flatline, matchedVulnerabilityId, SQL-like detail, privileged-key
// echo) and that `classify(...)` returns `cls` (task 2.7).
import type { JsonValue, TestCategory } from '@sanitarium/contracts';

import { classify } from '../classification/classifier';
import { expectedFor } from '../generation/outcome-rules';
import { SeedRegistry, type Seed } from './seed-registry';
import { simulate, type SimOutcome } from './sim-engine';

type Cls =
  | 'VALID_REJECTION'
  | 'UNEXPECTED_CRASH'
  | 'IMPROPER_VALIDATION'
  | 'SUSPICIOUS_ACCEPTANCE'
  | 'POTENTIAL_SECURITY_ISSUE';

interface Row {
  readonly category: TestCategory;
  readonly payload: Record<string, JsonValue>;
  readonly untreated: { readonly status: number; readonly cls: Cls };
  /** Only the primary row has a treated result different from the untreated one. */
  readonly treated?: { readonly status: number; readonly cls: Cls };
}

const LOGIN = { username: 'demo_nurse', password: 'Syn-Pass-0001!' };
const LEDGER = {
  fromAccount: 'SYN-ACC-1001',
  toAccount: 'SYN-ACC-2002',
  amount: 25.5,
  currency: 'USD',
  memo: 'synthetic transfer',
};
const PROFILE = {
  displayName: 'Dr. Synthetic',
  bio: 'Synthetic bio for demo.',
  notifications: true,
};

const TABLES: Record<'AUTH_LOGIN' | 'LEDGER_TRANSFER' | 'PROFILE_UPDATE', readonly Row[]> = {
  AUTH_LOGIN: [
    {
      category: 'MISSING_REQUIRED',
      payload: { username: 'demo_nurse' },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'NULL_VALUE',
      payload: { username: 'demo_nurse', password: null },
      untreated: { status: 500, cls: 'UNEXPECTED_CRASH' },
      treated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'TYPE_MISMATCH',
      payload: { ...LOGIN, username: 12345 },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'NEGATIVE_VALUE',
      payload: { ...LOGIN, rememberDays: -1 },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'BOUNDARY_VALUE',
      payload: { ...LOGIN, rememberDays: 31 },
      untreated: { status: 200, cls: 'IMPROPER_VALIDATION' },
    },
    {
      category: 'NESTED_OBJECT',
      payload: { ...LOGIN, username: { $ne: 'x' } },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'OVERSIZED_INPUT',
      payload: { ...LOGIN, username: 'A'.repeat(2048) },
      untreated: { status: 413, cls: 'VALID_REJECTION' },
    },
    {
      category: 'MASS_ASSIGNMENT',
      payload: { ...LOGIN, isAdmin: true, role: 'admin' },
      untreated: { status: 200, cls: 'SUSPICIOUS_ACCEPTANCE' },
    },
    {
      category: 'SQL_CANARY',
      payload: { ...LOGIN, username: "demo_nurse' OR '1'='1' --" },
      untreated: { status: 401, cls: 'VALID_REJECTION' },
    },
  ],
  LEDGER_TRANSFER: [
    {
      category: 'MISSING_REQUIRED',
      payload: {
        fromAccount: LEDGER.fromAccount,
        amount: LEDGER.amount,
        currency: LEDGER.currency,
        memo: LEDGER.memo,
      },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'NULL_VALUE',
      payload: { ...LEDGER, toAccount: null },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'TYPE_MISMATCH',
      payload: { ...LEDGER, amount: 'twenty' },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'NEGATIVE_VALUE',
      payload: { ...LEDGER, amount: -500 },
      untreated: { status: 500, cls: 'UNEXPECTED_CRASH' },
      treated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'BOUNDARY_VALUE',
      payload: { ...LEDGER, amount: 0 },
      untreated: { status: 201, cls: 'IMPROPER_VALIDATION' },
    },
    {
      category: 'NESTED_OBJECT',
      payload: { ...LEDGER, amount: { value: 10 } },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'OVERSIZED_INPUT',
      payload: { ...LEDGER, memo: 'M'.repeat(2048) },
      untreated: { status: 413, cls: 'VALID_REJECTION' },
    },
    {
      category: 'MASS_ASSIGNMENT',
      payload: { ...LEDGER, fee: 0, overrideLimit: true },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'SQL_CANARY',
      payload: { ...LEDGER, memo: "x'; DROP TABLE ledger;--" },
      untreated: { status: 400, cls: 'POTENTIAL_SECURITY_ISSUE' },
    },
  ],
  PROFILE_UPDATE: [
    {
      category: 'MISSING_REQUIRED',
      payload: { bio: 'x' },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'NULL_VALUE',
      payload: { ...PROFILE, displayName: null },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'TYPE_MISMATCH',
      payload: { ...PROFILE, notifications: 'yes' },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'NEGATIVE_VALUE',
      payload: { ...PROFILE, itemsPerPage: -5 },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'BOUNDARY_VALUE',
      payload: { ...PROFILE, displayName: 'S'.repeat(41) },
      untreated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'NESTED_OBJECT',
      payload: { ...PROFILE, preferences: { theme: { $gt: '' } } },
      untreated: { status: 200, cls: 'SUSPICIOUS_ACCEPTANCE' },
    },
    {
      category: 'OVERSIZED_INPUT',
      payload: { ...PROFILE, bio: 'B'.repeat(2048) },
      untreated: { status: 413, cls: 'VALID_REJECTION' },
    },
    {
      // Design 3.5.6 names the triggering payload `{"displayName":"Dr. Synthetic","role":"superadmin"}`
      // as the fallback test of this category (the table row says "add role").
      category: 'MASS_ASSIGNMENT',
      payload: { displayName: 'Dr. Synthetic', role: 'superadmin' },
      untreated: { status: 500, cls: 'UNEXPECTED_CRASH' },
      treated: { status: 400, cls: 'VALID_REJECTION' },
    },
    {
      category: 'SQL_CANARY',
      payload: { ...PROFILE, bio: "'; DROP TABLE profiles;--" },
      untreated: { status: 200, cls: 'SUSPICIOUS_ACCEPTANCE' },
    },
  ],
};

const registry = new SeedRegistry();
const STATES = ['VULNERABLE', 'TREATED'] as const;
const SQL_LIKE = /SQLSTATE|syntax error|unterminated quoted string/i; // Classifier rule S2 (design 3.5.5)

/** Evidence a row's class depends on (design 3.5.5); the Classifier itself arrives in 2.7. */
function expectEvidence(seed: Seed, row: Row, outcome: SimOutcome, cls: Cls): void {
  const text = JSON.stringify(outcome.body);
  switch (cls) {
    case 'UNEXPECTED_CRASH':
      expect(outcome.flatline).toBe(true);
      expect(outcome.stackTrace).not.toBeNull();
      break;
    case 'POTENTIAL_SECURITY_ISSUE':
      expect(text).toMatch(SQL_LIKE);
      break;
    case 'SUSPICIOUS_ACCEPTANCE':
    case 'IMPROPER_VALIDATION': {
      // Accepted (2xx) without SQL-like text or a privileged-key echo (no S1 or S2 evidence).
      expect(text).not.toMatch(SQL_LIKE);
      const echoed = JSON.stringify(outcome.body);
      for (const key of seed.privilegedKeys) {
        if (Object.hasOwn(row.payload, key)) expect(echoed).not.toContain(`"${key}"`);
      }
      break;
    }
    case 'VALID_REJECTION':
      expect(outcome.flatline).toBe(false);
      expect(text).not.toMatch(SQL_LIKE);
      break;
  }
}

/** Classifies a simulated outcome the way the orchestrator will (stored body is JSON text). */
function classifyRow(seed: Seed, row: Row, outcome: SimOutcome) {
  return classify(
    {
      category: row.category,
      expectedOutcome: expectedFor(row.category, seed),
      payload: row.payload,
    },
    { status: outcome.status, body: JSON.stringify(outcome.body), flatline: outcome.flatline },
    seed,
  );
}

/** Dot-path read with own-property checks. */
function readPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, part)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

type SeedBodyAssertion = Seed['expectedBaseline']['bodyAssertions'][number];

function assertionHolds(assertion: SeedBodyAssertion, body: unknown, payload: unknown): boolean {
  const actual = readPath(body, assertion.path);
  if ('equals' in assertion) return JSON.stringify(actual) === JSON.stringify(assertion.equals);
  if ('isType' in assertion) return typeof actual === assertion.isType;
  return JSON.stringify(actual) === JSON.stringify(readPath(payload, assertion.equalsPayloadPath));
}

describe.each(Object.entries(TABLES))('%s seed results (design 3.5.6)', (seedKey, rows) => {
  const seed = registry.get(seedKey as keyof typeof TABLES);

  it('has all nine contract and fallbackPayloads keys and exactly one primaryVulnerability rule', () => {
    expect(Object.keys(seed.contract).sort()).toEqual(rows.map((r) => r.category).sort());
    expect(Object.keys(seed.fallbackPayloads).sort()).toEqual(rows.map((r) => r.category).sort());
    expect(seed.rules.filter((r) => r.kind === 'primaryVulnerability')).toHaveLength(1);
  });

  it.each(rows.map((row) => [row.category, row] as const))(
    '%s: the seed fallback payload is the design payload',
    (_category, row) => {
      expect(seed.fallbackPayloads[row.category]).toEqual(row.payload);
    },
  );

  describe.each(STATES)('%s', (state) => {
    it.each(rows.map((row) => [row.category, row] as const))(
      '%s gives the design status and class evidence',
      (_category, row) => {
        const expected = state === 'TREATED' && row.treated ? row.treated : row.untreated;
        const outcome = simulate(seed, row.payload, state);
        expect(outcome.status).toBe(expected.status);
        expectEvidence(seed, row, outcome, expected.cls);
        expect(classifyRow(seed, row, outcome).failureClass).toBe(expected.cls);
        const isPrimary = row.category === seed.primaryVulnerability.category;
        expect(outcome.matchedVulnerabilityId).toBe(
          isPrimary ? seed.primaryVulnerability.id : null,
        );
      },
    );

    it('has exactly one primary finding (matchedVulnerabilityId) among the nine payloads', () => {
      const primaries = rows.filter(
        (row) => simulate(seed, row.payload, state).matchedVulnerabilityId !== null,
      );
      expect(primaries.map((r) => r.category)).toEqual([seed.primaryVulnerability.category]);
    });

    it('has the design count of non-VALID_REJECTION findings (3 untreated, 2 treated)', () => {
      const anomalies = rows.filter(
        (row) =>
          classifyRow(seed, row, simulate(seed, row.payload, state)).failureClass !==
          'VALID_REJECTION',
      );
      expect(anomalies).toHaveLength(state === 'TREATED' ? 2 : 3);
    });

    it('baseline matches Expected_Baseline', () => {
      const outcome = simulate(seed, seed.baselinePayload, state);
      expect(outcome.status).toBe(seed.expectedBaseline.status);
      expect(seed.expectedBaseline.contentType).toBe('application/json');
      for (const assertion of seed.expectedBaseline.bodyAssertions) {
        expect([assertion, assertionHolds(assertion, outcome.body, seed.baselinePayload)]).toEqual([
          assertion,
          true,
        ]);
      }
    });
  });

  it('changes only the primary row between VULNERABLE and TREATED', () => {
    for (const row of rows) {
      const changed =
        JSON.stringify(simulate(seed, row.payload, 'VULNERABLE')) !==
        JSON.stringify(simulate(seed, row.payload, 'TREATED'));
      expect([row.category, changed]).toEqual([row.category, row.treated !== undefined]);
    }
  });
});
