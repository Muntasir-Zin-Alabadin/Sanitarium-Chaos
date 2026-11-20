import { ExaminationView, type ExecutionResult } from '@sanitarium/contracts';

// Synthetic ExaminationView fixtures for frontend tests, parsed with the strict schema.

export const PATIENT_ID = '3f2b8c1e-5d4a-4b6c-8e9f-0a1b2c3d4e5f';
export const EXAMINATION_ID = '9b1d2c3e-4f5a-4b6c-8d7e-1f2a3b4c5d6e';
const TC = [
  'a1111111-1111-4111-8111-111111111111',
  'a2222222-2222-4222-8222-222222222222',
  'a3333333-3333-4333-8333-333333333333',
] as const;
const RES = [
  'b0000000-0000-4000-8000-000000000000',
  'b1111111-1111-4111-8111-111111111111',
  'b2222222-2222-4222-8222-222222222222',
] as const;
const FIND = [
  'c1111111-1111-4111-8111-111111111111',
  'c2222222-2222-4222-8222-222222222222',
] as const;
const AT = '2026-11-21T10:00:00.000Z';

function result(
  id: string,
  testCaseId: string | null,
  status: number,
  extra: Partial<ExecutionResult> = {},
): ExecutionResult {
  return {
    id,
    examinationId: EXAMINATION_ID,
    testCaseId,
    kind: testCaseId === null ? 'BASELINE' : 'ADVERSARIAL',
    status,
    body: '{"ok":true}',
    bodyTruncated: false,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    latencyMs: 1.6,
    flatline: false,
    stackTrace: null,
    meta: {
      executorKind: 'DEMO_LAB',
      executionMode: 'DIRECT_SERVICE_INVOCATION',
      matchedVulnerabilityId: null,
      treatmentState: 'VULNERABLE',
      treatmentVersion: 0,
      resetEpoch: 0,
    },
    createdAt: AT,
    ...extra,
  };
}

const testCase = (i: number, name: string, category: string, expectReject: boolean) => ({
  id: TC[i],
  ordinal: i + 1,
  name,
  category,
  payload: { amount: -1 },
  purpose: 'Synthetic purpose',
  securityConcern: 'Synthetic concern',
  expectedOutcome: expectReject
    ? { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 }
    : { kind: 'NO_SERVER_ERROR' },
  source: 'DETERMINISTIC_FALLBACK',
});

const finding = (i: number, failureClass: string, status: number, isPrimary: boolean) => ({
  id: FIND[i],
  examinationId: EXAMINATION_ID,
  testCaseId: TC[i],
  resultId: RES[i + 1],
  failureClass,
  ruleId: failureClass === 'VALID_REJECTION' ? 'C1' : 'C2',
  severity: isPrimary ? 'HIGH' : 'INFO',
  confidence: 'HIGH',
  justification: 'Synthetic justification',
  expected: { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 },
  actual: { status, bodyExcerpt: '<script>alert(1)</script>' },
  deterministicObservation: 'Synthetic observation',
  isPrimary,
  resetEpoch: 0,
  beforeReset: false,
});

/** COMPLETED: baseline, a primary flatline crash, a valid rejection, one not executed. */
export function completedView(overrides: Record<string, unknown> = {}): ExaminationView {
  return ExaminationView.parse({
    id: EXAMINATION_ID,
    patientId: PATIENT_ID,
    status: 'COMPLETED',
    resetEpoch: 0,
    startedAt: AT,
    finishedAt: AT,
    generation: {
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'NOT_CONFIGURED',
      discards: [],
    },
    plannedCount: 3,
    executedCount: 2,
    notExecutedCount: 1,
    baseline: result(RES[0], null, 200),
    // Out of ordinal order on purpose: rows must follow the ordinal.
    testCases: [
      testCase(2, 'Oversized note', 'OVERSIZED_INPUT', true),
      testCase(0, 'Negative amount', 'NEGATIVE_VALUE', true),
      testCase(1, 'Missing amount', 'MISSING_REQUIRED', true),
    ],
    results: [
      result(RES[1], TC[0], 500, {
        flatline: true,
        body: '<img src=x onerror=alert(1)>',
        stackTrace: 'Error: synthetic\n    at LedgerService.transfer',
      }),
      result(RES[2], TC[1], 400),
    ],
    findings: [
      finding(0, 'UNEXPECTED_CRASH', 500, true),
      finding(1, 'VALID_REJECTION', 400, false),
    ],
    ...overrides,
  });
}
