// Test support for the Classifier properties (Properties 4 and 5). Excluded from the build.
//
// `oracleClassify` restates the rule table of design 3.5.5 independently of classifier.ts:
// it uses its own echo search with `isDeepStrictEqual` and its own SQL regex.
import { isDeepStrictEqual } from 'node:util';

import {
  TestCategory,
  type ClassifierRuleId,
  type ExpectedOutcome,
  type FailureClass,
} from '@sanitarium/contracts';
import fc from 'fast-check';

import type { ClassifierResult, ClassifierTestCase } from './classifier';

export interface ClassifierCase {
  readonly testCase: ClassifierTestCase;
  readonly result: ClassifierResult;
  readonly privilegedKeys: readonly string[];
}

const PRIVILEGED = ['role', 'isAdmin', 'isVerified', 'permissions', 'fee', 'overrideLimit'];
const REJECT: ExpectedOutcome = { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 };
const NO_5XX: ExpectedOutcome = { kind: 'NO_SERVER_ERROR' };

const scalarArb = fc.oneof(
  fc.constantFrom('admin', 'viewer', 'superadmin', true, false, null, 0, 1),
  fc.integer({ min: -5, max: 5 }),
  fc.string({ maxLength: 6 }),
);

const payloadArb: fc.Arbitrary<Record<string, unknown>> = fc
  .tuple(
    fc.dictionary(fc.constantFrom(...PRIVILEGED), scalarArb, { maxKeys: 3 }),
    fc.dictionary(fc.string({ minLength: 1, maxLength: 6 }), scalarArb, { maxKeys: 3 }),
  )
  .map(([privileged, other]) => Object.fromEntries([...Object.entries(other), ...Object.entries(privileged)]));

const SQL_SNIPPETS = [
  'unterminated quoted string at or near "x\'" (SQLSTATE 42601)',
  'ERROR: syntax error at or near "DROP"',
  'sqlstate 22P02',
  'Syntax Error',
];

/** Response body text built around the payload: echoes, changed values, SQL text, noise. */
function bodyArb(payload: Record<string, unknown>): fc.Arbitrary<string> {
  const keys = Object.keys(payload);
  const echoArb = fc
    .subarray(keys)
    .chain((picked) =>
      fc.tuple(
        fc.constant(Object.fromEntries(picked.map((k) => [k, payload[k]]))),
        fc.dictionary(fc.constantFrom(...PRIVILEGED), scalarArb, { maxKeys: 2 }),
        fc.boolean(),
      ),
    )
    .map(([echo, noise, nest]) => {
      const inner = { ...noise, ...echo };
      return JSON.stringify(nest ? { status: 'UPDATED', profile: inner } : [inner]);
    });
  return fc.oneof(
    { weight: 4, arbitrary: echoArb },
    { weight: 2, arbitrary: fc.constantFrom(...SQL_SNIPPETS).map((d) => JSON.stringify({ error: 'DATABASE_ERROR', detail: d })) },
    { weight: 1, arbitrary: echoArb.map((text) => text.slice(0, Math.max(0, text.length - 3))) }, // truncated
    { weight: 2, arbitrary: fc.jsonValue({ maxDepth: 3 }).map((v) => JSON.stringify(v)) },
    { weight: 1, arbitrary: fc.string({ maxLength: 40 }) },
  );
}

export const statusArb = fc.oneof(
  fc.constantFrom(200, 201, 204, 302, 400, 401, 404, 413, 422, 500, 502, 503),
  fc.integer({ min: 100, max: 599 }),
);

export function classifierCaseArb(
  seedKeys: readonly (readonly string[])[],
  status: fc.Arbitrary<number> = statusArb,
  flatline: fc.Arbitrary<boolean> = fc.boolean(),
): fc.Arbitrary<ClassifierCase> {
  return fc
    .record({
      category: fc.oneof(
        { weight: 3, arbitrary: fc.constant<TestCategory>('MASS_ASSIGNMENT') },
        { weight: 6, arbitrary: fc.constantFrom(...TestCategory.options) },
      ),
      expectedOutcome: fc.constantFrom(REJECT, NO_5XX),
      payload: payloadArb,
      status,
      flatline,
      privilegedKeys: fc.oneof(
        fc.constantFrom(...seedKeys),
        fc.subarray(PRIVILEGED),
      ),
    })
    .chain((c) =>
      bodyArb(c.payload).map(
        (body): ClassifierCase => ({
          testCase: { category: c.category, expectedOutcome: c.expectedOutcome, payload: c.payload },
          result: { status: c.status, body, flatline: c.flatline },
          privilegedKeys: c.privilegedKeys,
        }),
      ),
    );
}

// ---------- independent oracle ----------

function findsKeyValue(node: unknown, key: string, value: unknown): boolean {
  if (Array.isArray(node)) return node.some((item) => findsKeyValue(item, key, value));
  if (typeof node !== 'object' || node === null) return false;
  const record = node as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(record, key) && isDeepStrictEqual(record[key], value)) {
    return true;
  }
  return Object.values(record).some((child) => findsKeyValue(child, key, value));
}

/** Design 3.5.5 S1 evidence: a privileged key sent in the payload appears with its value. */
export function oracleS1(c: ClassifierCase): boolean {
  const { testCase, result } = c;
  if (testCase.category !== 'MASS_ASSIGNMENT') return false;
  if (result.status < 200 || result.status > 299) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.body);
  } catch {
    return false;
  }
  const payload = testCase.payload as Record<string, unknown>;
  return c.privilegedKeys.some(
    (key) =>
      Object.prototype.hasOwnProperty.call(payload, key) && findsKeyValue(parsed, key, payload[key]),
  );
}

/** Design 3.5.5 S2 evidence. */
export function oracleS2(c: ClassifierCase): boolean {
  const text = c.result.body.toLowerCase();
  return ['sqlstate', 'syntax error', 'unterminated quoted string'].some((s) => text.includes(s));
}

export const RULE_TABLE: Readonly<
  Record<ClassifierRuleId, { cls: FailureClass; severity: string; confidence: string }>
> = {
  S1: { cls: 'POTENTIAL_SECURITY_ISSUE', severity: 'HIGH', confidence: 'MEDIUM' },
  S2: { cls: 'POTENTIAL_SECURITY_ISSUE', severity: 'MEDIUM', confidence: 'HIGH' },
  C1: { cls: 'UNEXPECTED_CRASH', severity: 'HIGH', confidence: 'HIGH' },
  C2: { cls: 'VALID_REJECTION', severity: 'INFO', confidence: 'HIGH' },
  C3: { cls: 'SUSPICIOUS_ACCEPTANCE', severity: 'MEDIUM', confidence: 'MEDIUM' },
  C4: { cls: 'IMPROPER_VALIDATION', severity: 'MEDIUM', confidence: 'HIGH' },
  C5: { cls: 'VALID_REJECTION', severity: 'INFO', confidence: 'MEDIUM' },
};

export function oracleRule(c: ClassifierCase): ClassifierRuleId {
  const { status, flatline } = c.result;
  if (oracleS1(c)) return 'S1';
  if (oracleS2(c)) return 'S2';
  if (status >= 500 || flatline) return 'C1';
  if (c.testCase.expectedOutcome.kind === 'NO_SERVER_ERROR') return 'C5';
  if (status >= 400 && status <= 499) return 'C2';
  return ['MASS_ASSIGNMENT', 'SQL_CANARY', 'NESTED_OBJECT'].includes(c.testCase.category)
    ? 'C3'
    : 'C4';
}
