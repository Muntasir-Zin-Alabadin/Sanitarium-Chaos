// matchesExpectedBaseline (design 3.5.7; Req 7.3, 7.4, 18.3).
//
// Pure. A Baseline_Test result matches when its status equals the recorded expected status,
// its content-type header contains the expected content type, and every body assertion
// holds on the parsed body. A body that is not JSON (for example truncated) fails every
// assertion. Paths are read with own-property checks only. Verify Cure (task 2.23) uses the
// same function, so neither assumes HTTP 200.
import type { BodyAssertion, ExpectedBaseline } from '@sanitarium/contracts';

import { canonicalJson } from '../generation/canonical-json';

export interface BaselineResult {
  readonly status: number;
  /** Stored response body text. */
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** A BodyAssertion that may be deeply readonly (frozen seed data). */
export type ReadonlyBodyAssertion =
  | { readonly path: string; readonly equals: unknown }
  | {
      readonly path: string;
      readonly isType: Extract<BodyAssertion, { isType: unknown }>['isType'];
    }
  | { readonly path: string; readonly equalsPayloadPath: string };

export type ReadonlyExpectedBaseline = {
  readonly status: ExpectedBaseline['status'];
  readonly contentType: ExpectedBaseline['contentType'];
  readonly bodyAssertions: readonly ReadonlyBodyAssertion[];
};

const MISSING = Symbol('missing');

/** Dot-path read with own-property checks; MISSING when any segment is absent. */
function readPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, part)) {
      return MISSING;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function parseBody(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return MISSING;
  }
}

function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

export function assertionHolds(
  assertion: ReadonlyBodyAssertion,
  body: unknown,
  payload: unknown,
): boolean {
  const actual = readPath(body, assertion.path);
  if (actual === MISSING) return false;
  if ('equals' in assertion) return canonicalJson(actual) === canonicalJson(assertion.equals);
  if ('isType' in assertion) return jsonType(actual) === assertion.isType;
  const sent = readPath(payload, assertion.equalsPayloadPath);
  return sent !== MISSING && canonicalJson(actual) === canonicalJson(sent);
}

function contentTypeOf(headers: Readonly<Record<string, string>>): string {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'content-type') return headers[key] ?? '';
  }
  return '';
}

/** The response behavior part of the Expected_Baseline: content type and every assertion. */
export function matchesExpectedResponse(
  result: BaselineResult,
  expected: Omit<ReadonlyExpectedBaseline, 'status'>,
  payload: unknown,
): boolean {
  if (!contentTypeOf(result.headers).toLowerCase().includes(expected.contentType.toLowerCase())) {
    return false;
  }
  const body = parseBody(result.body);
  return expected.bodyAssertions.every((assertion) => assertionHolds(assertion, body, payload));
}

/** True when the result satisfies the Expected_Baseline (status, content type, assertions). */
export function matchesExpectedBaseline(
  result: BaselineResult,
  expected: ReadonlyExpectedBaseline,
  payload: unknown,
): boolean {
  return result.status === expected.status && matchesExpectedResponse(result, expected, payload);
}
