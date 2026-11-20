// Classifier (design 3.5.5; Req 14.1 to 14.3, 14.5 to 14.8).
//
// A pure function of the TestCase category, its Outcome_Rules expectation and payload, and
// the ExecutionResult status, body and flatline flag. First matching rule wins:
//
//   S1  MASS_ASSIGNMENT, 2xx, body echoes a privileged key sent in the payload  POTENTIAL_SECURITY_ISSUE
//   S2  body matches SQL-like database error text                               POTENTIAL_SECURITY_ISSUE
//   C1  status >= 500 or flatline                                               UNEXPECTED_CRASH
//   C2  expected REJECT_CLIENT_ERROR, 4xx                                       VALID_REJECTION
//   C3  expected REJECT_CLIENT_ERROR, below 400, MASS_ASSIGNMENT/SQL_CANARY/NESTED_OBJECT  SUSPICIOUS_ACCEPTANCE
//   C4  expected REJECT_CLIENT_ERROR, below 400, other category                 IMPROPER_VALIDATION
//   C5  expected NO_SERVER_ERROR, below 500                                     VALID_REJECTION
//
// The input types carry no AI note, no AI expectation and no `meta`, so the Classifier
// cannot read them (Req 14.8). `isPrimary` is set by the orchestrator from
// `meta.matchedVulnerabilityId`, never here.
import type {
  ClassifierRuleId,
  Confidence,
  ExpectedOutcome,
  FailureClass,
  Severity,
  TestCategory,
} from '@sanitarium/contracts';

import { canonicalJson } from '../generation/canonical-json';

export interface ClassifierTestCase {
  readonly category: TestCategory;
  readonly expectedOutcome: Readonly<ExpectedOutcome>;
  /** The stored payload; read only by rule S1 to tell an echo from a default value. */
  readonly payload: unknown;
}

export interface ClassifierResult {
  readonly status: number;
  /** Stored (possibly truncated) response body text. */
  readonly body: string;
  readonly flatline: boolean;
}

export interface ClassifierSeed {
  readonly privilegedKeys: readonly string[];
}

export interface ClassifiedFinding {
  readonly failureClass: FailureClass;
  readonly ruleId: ClassifierRuleId;
  readonly severity: Severity;
  readonly confidence: Confidence;
  readonly justification: string;
}

/** Rule S2 evidence: simulated database error text in the body. */
export const SQL_ERROR_TEXT = /SQLSTATE|syntax error|unterminated quoted string/i;

const SUSPICIOUS_CATEGORIES: ReadonlySet<TestCategory> = new Set([
  'MASS_ASSIGNMENT',
  'SQL_CANARY',
  'NESTED_OBJECT',
]);

/** Bound on the body walk; stored bodies are at most 8 KB. */
const MAX_ECHO_DEPTH = 8;

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseBody(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined; // truncated or non-JSON body: no echo evidence
  }
}

/** True when some object inside `body` has own key `key` with a value equal to `expected`. */
function containsKeyValue(body: unknown, key: string, expected: string, depth: number): boolean {
  if (depth > MAX_ECHO_DEPTH) return false;
  if (Array.isArray(body)) {
    return body.some((item) => containsKeyValue(item, key, expected, depth + 1));
  }
  if (!isPlainObject(body)) return false;
  if (Object.hasOwn(body, key) && canonicalJson(body[key]) === expected) return true;
  return Object.keys(body).some((k) => containsKeyValue(body[k], key, expected, depth + 1));
}

/** The first privileged key that the payload sets and the 2xx body echoes back, if any. */
export function echoedPrivilegedKey(
  payload: unknown,
  body: string,
  privilegedKeys: readonly string[],
): string | null {
  if (!isPlainObject(payload)) return null;
  const sent = privilegedKeys.filter((k) => Object.hasOwn(payload, k) && payload[k] !== undefined);
  if (sent.length === 0) return null;
  const parsed = parseBody(body);
  for (const key of sent) {
    if (containsKeyValue(parsed, key, canonicalJson(payload[key]), 0)) return key;
  }
  return null;
}

function finding(
  failureClass: FailureClass,
  ruleId: ClassifierRuleId,
  severity: Severity,
  confidence: Confidence,
  justification: string,
): ClassifiedFinding {
  return { failureClass, ruleId, severity, confidence, justification };
}

export function classify(
  testCase: ClassifierTestCase,
  result: ClassifierResult,
  seed: ClassifierSeed,
): ClassifiedFinding {
  const { status } = result;
  const is2xx = status >= 200 && status <= 299;

  if (testCase.category === 'MASS_ASSIGNMENT' && is2xx) {
    const key = echoedPrivilegedKey(testCase.payload, result.body, seed.privilegedKeys);
    if (key !== null) {
      return finding(
        'POTENTIAL_SECURITY_ISSUE',
        'S1',
        'HIGH',
        'MEDIUM',
        `Rule S1: status ${status} accepted the privileged key "${key}" and the response echoes it; potential mass assignment.`,
      );
    }
  }

  if (SQL_ERROR_TEXT.test(result.body)) {
    return finding(
      'POTENTIAL_SECURITY_ISSUE',
      'S2',
      'MEDIUM',
      'HIGH',
      `Rule S2: the status ${status} response contains SQL-like database error text; potential information leak.`,
    );
  }

  if (status >= 500 || result.flatline) {
    return finding(
      'UNEXPECTED_CRASH',
      'C1',
      'HIGH',
      'HIGH',
      result.flatline
        ? `Rule C1: simulated fault (flatline) with status ${status}; unhandled server error observed.`
        : `Rule C1: status ${status}; unhandled server error observed.`,
    );
  }

  if (testCase.expectedOutcome.kind === 'REJECT_CLIENT_ERROR') {
    if (status >= 400) {
      return finding(
        'VALID_REJECTION',
        'C2',
        'INFO',
        'HIGH',
        `Rule C2: expected a client error (4xx) and received ${status}.`,
      );
    }
    if (SUSPICIOUS_CATEGORIES.has(testCase.category)) {
      return finding(
        'SUSPICIOUS_ACCEPTANCE',
        'C3',
        'MEDIUM',
        'MEDIUM',
        `Rule C3: expected a client error (4xx) but the ${testCase.category} payload was accepted with status ${status}.`,
      );
    }
    return finding(
      'IMPROPER_VALIDATION',
      'C4',
      'MEDIUM',
      'HIGH',
      `Rule C4: expected a client error (4xx) but the ${testCase.category} payload was accepted with status ${status}; validation is missing.`,
    );
  }

  return finding(
    'VALID_REJECTION',
    'C5',
    'INFO',
    'MEDIUM',
    `Rule C5: handled without server error (status ${status}).`,
  );
}
