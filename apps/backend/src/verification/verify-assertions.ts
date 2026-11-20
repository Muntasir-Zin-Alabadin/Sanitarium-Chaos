// Verify Cure assertions A1 to A6 and the overall verdict (design 3.8; Req 18.2 to 18.5,
// 18.9).
//
// Pure. The assertions read only the recorded replay and baseline results, the seed's
// treated behavior and the Patient's recorded Expected_Baseline. Expected and observed
// texts are recorded facts (status codes, error codes, field names), never the payload.
import type {
  VerificationAssertion,
  VerificationAssertionId,
  VerifyResult,
} from '@sanitarium/contracts';

import type { Seed } from '../demo-lab/seed-registry';
import {
  assertionHolds,
  matchesExpectedResponse,
  type ReadonlyExpectedBaseline,
} from '../examination/baseline-match';
import { truncateUtf8 } from '../execution/truncate';

/** The recorded fields of one Verify Cure execution the assertions read. */
export interface VerifyEvidence {
  readonly status: number;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly flatline: boolean;
  readonly meta: { readonly treatmentVersion: number };
}

export interface AssertionInput {
  /** Treated behavior of the Primary_Vulnerability (status 400 and the rejected field). */
  readonly treated: Seed['primaryVulnerability']['treated'];
  /** The Expected_Baseline recorded for the Patient (Req 7, 18.3). */
  readonly expectedBaseline: ReadonlyExpectedBaseline;
  /** The valid baseline payload, for `equalsPayloadPath` body assertions. */
  readonly baselinePayload: unknown;
  readonly replay: VerifyEvidence;
  readonly baseline: VerifyEvidence;
}

/** Stored length of `expected` and `observed` (contracts VerificationAssertion). */
const TEXT_MAX = 300;

const text = (value: string): string => truncateUtf8(value, TEXT_MAX).text;

function assertion(
  id: VerificationAssertionId,
  expected: string,
  observed: string,
  passed: boolean,
): VerificationAssertion {
  return { id, expected: text(expected), observed: text(observed), passed };
}

function parseJson(body: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(body) as unknown };
  } catch {
    return { ok: false };
  }
}

function ownValue(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}

/** Own `field` strings of the `details` array of a validation body. */
function detailFields(body: unknown): string[] {
  const details = ownValue(body, 'details');
  if (!Array.isArray(details)) return [];
  const fields: string[] = [];
  for (const item of details) {
    const field = ownValue(item, 'field');
    if (typeof field === 'string') fields.push(field);
  }
  return fields;
}

/** A3: the replay body is the treated validation error naming the rejected field. */
function replayBody(input: AssertionInput): VerificationAssertion {
  const field = input.treated.field;
  const expected = `error VALIDATION_FAILED with a detail for field "${field}"`;
  const parsed = parseJson(input.replay.body);
  if (!parsed.ok) return assertion('REPLAY_BODY', expected, 'body is not JSON', false);
  const error = ownValue(parsed.value, 'error');
  const fields = detailFields(parsed.value);
  const observed = `error ${typeof error === 'string' ? error : 'missing'}; detail fields: ${
    fields.length === 0 ? 'none' : fields.join(', ')
  }`;
  return assertion(
    'REPLAY_BODY',
    expected,
    observed,
    error === 'VALIDATION_FAILED' && fields.includes(field),
  );
}

/** A5: content type and every body assertion of the Expected_Baseline hold. */
function baselineBody(input: AssertionInput): VerificationAssertion {
  const expected = input.expectedBaseline;
  const total = expected.bodyAssertions.length;
  const passed = matchesExpectedResponse(input.baseline, expected, input.baselinePayload);
  const parsed = parseJson(input.baseline.body);
  const holding = parsed.ok
    ? expected.bodyAssertions.filter((a) => assertionHolds(a, parsed.value, input.baselinePayload))
        .length
    : 0;
  return assertion(
    'BASELINE_BODY',
    `content type ${expected.contentType} and ${total} of ${total} body assertions hold`,
    `${passed ? 'content type matches' : 'response behavior differs'}; ${holding} of ${total} body assertions hold`,
    passed,
  );
}

/** The six assertions in the fixed order A1 to A6. */
export function verificationAssertions(input: AssertionInput): VerificationAssertion[] {
  const { replay, baseline, treated, expectedBaseline } = input;
  return [
    assertion(
      'REPLAY_STATUS',
      `status ${treated.status}`,
      `status ${replay.status}`,
      replay.status === treated.status,
    ),
    assertion(
      'REPLAY_NO_CRASH',
      'status below 500 and no flatline',
      `status ${replay.status}; flatline ${replay.flatline ? 'recorded' : 'not recorded'}`,
      replay.status < 500 && !replay.flatline,
    ),
    replayBody(input),
    assertion(
      'BASELINE_STATUS',
      `status ${expectedBaseline.status}`,
      `status ${baseline.status}`,
      baseline.status === expectedBaseline.status,
    ),
    baselineBody(input),
    assertion(
      'STATE_STABLE',
      `the same treatment version for replay and baseline`,
      `replay version ${replay.meta.treatmentVersion}; baseline version ${baseline.meta.treatmentVersion}`,
      replay.meta.treatmentVersion === baseline.meta.treatmentVersion,
    ),
  ];
}

export interface Verdict {
  readonly result: VerifyResult;
  /** Ids of the failed assertions, in order (Req 18.5). */
  readonly failed: VerificationAssertionId[];
}

/** PASS exactly when the list is non-empty and every assertion passed (Req 18.4, 18.5). */
export function overallVerdict(
  assertions: readonly Pick<VerificationAssertion, 'id' | 'passed'>[],
): Verdict {
  const failed = assertions.filter((a) => !a.passed).map((a) => a.id);
  return { result: assertions.length > 0 && failed.length === 0 ? 'PASS' : 'FAIL', failed };
}
