import {
  AutopsyView,
  VerificationView,
  type ExecutionResult,
  type FindingView,
} from '@sanitarium/contracts';
import { completedView } from '@/lib/examination/__fixtures__/examination';

// Synthetic Autopsy and Verify Cure fixtures for frontend tests, parsed with strict schemas.

export const AUTOPSY_ID = 'd1111111-1111-4111-8111-111111111111';
export const ATTEMPT_IDS = [
  'e1111111-1111-4111-8111-111111111111',
  'e2222222-2222-4222-8222-222222222222',
] as const;

const view = completedView();
export const PRIMARY: FindingView = view.findings[0]!;
/** A non-primary weakness (the fixture's second finding re-classed). */
export const OTHER: FindingView = { ...view.findings[1]!, failureClass: 'IMPROPER_VALIDATION' };

export function autopsyView(overrides: Record<string, unknown> = {}): AutopsyView {
  return AutopsyView.parse({
    id: AUTOPSY_ID,
    findingId: PRIMARY.id,
    createdAt: '2026-11-21T10:01:00.000Z',
    report: {
      probableRootCause: 'The transfer amount is not range-checked <b>before</b> use.',
      evidence: ['Status 500 observed', 'Synthetic stack: LedgerService.transfer'],
      interpretation: 'Negative amounts reach the ledger <script>x</script>.',
      severity: 'HIGH',
      confidence: 'HIGH',
      remediation: 'Reject amounts below 1 with a 400 validation error.',
      codeExample: {
        before: 'transfer(dto) { return this.ledger.move(dto.amount); }',
        after: 'transfer(dto) { if (dto.amount < 1) throw new BadRequestException(); }',
        isExactPatch: true,
      },
      forensicCommentary: 'Synthetic commentary',
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'NOT_CONFIGURED',
      ...overrides,
    },
  });
}

function evidence(
  id: string,
  kind: ExecutionResult['kind'],
  status: number,
  flatline: boolean,
  at: string,
  version: number,
  state: 'VULNERABLE' | 'TREATED',
  resetEpoch = 0,
): ExecutionResult {
  return {
    id,
    examinationId: null,
    testCaseId: kind === 'VERIFY_REPLAY' ? PRIMARY.testCaseId : null,
    kind,
    status,
    body: flatline ? '<img src=x onerror=alert(2)>' : '{"error":"VALIDATION_FAILED"}',
    bodyTruncated: false,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    // Sub-millisecond, as an in-process Demo_Lab call records it.
    latencyMs: 0.04,
    flatline,
    stackTrace: null,
    meta: {
      executorKind: 'DEMO_LAB',
      executionMode: 'DIRECT_SERVICE_INVOCATION',
      matchedVulnerabilityId: null,
      treatmentState: state,
      treatmentVersion: version,
      resetEpoch,
    },
    createdAt: at,
  };
}

const RESULT_IDS = [
  'f1111111-1111-4111-8111-111111111111',
  'f2222222-2222-4222-8222-222222222222',
  'f3333333-3333-4333-8333-333333333333',
  'f4444444-4444-4444-8444-444444444444',
] as const;

/** A Verify Cure attempt. PASS: treated (version 1); FAIL: untreated replay flatline. */
export function verificationView(
  result: 'PASS' | 'FAIL',
  options: { at?: string; resetEpoch?: number; version?: number; index?: 0 | 1 } = {},
): VerificationView {
  const at =
    options.at ?? (result === 'PASS' ? '2026-11-21T10:03:00.000Z' : '2026-11-21T10:02:00.000Z');
  const resetEpoch = options.resetEpoch ?? 0;
  const pass = result === 'PASS';
  const version = options.version ?? (pass ? 1 : 0);
  const state = pass ? 'TREATED' : 'VULNERABLE';
  const index = options.index ?? (pass ? 1 : 0);
  return VerificationView.parse({
    id: ATTEMPT_IDS[index],
    findingId: PRIMARY.id,
    result,
    assertions: [
      {
        id: 'REPLAY_STATUS',
        expected: 'status 400',
        observed: pass ? 'status 400' : 'status 500',
        passed: pass,
      },
      { id: 'BASELINE_STATUS', expected: 'status 200', observed: 'status 200', passed: true },
    ],
    before: view.results[0],
    after: {
      replay: evidence(
        RESULT_IDS[index * 2]!,
        'VERIFY_REPLAY',
        pass ? 400 : 500,
        !pass,
        at,
        version,
        state,
        resetEpoch,
      ),
      baseline: evidence(
        RESULT_IDS[index * 2 + 1]!,
        'VERIFY_BASELINE',
        200,
        false,
        at,
        version,
        state,
        resetEpoch,
      ),
    },
    treatmentSnapshot: { state, version, resetEpoch },
    executionModes: {
      before: 'DIRECT_SERVICE_INVOCATION',
      replay: 'DIRECT_SERVICE_INVOCATION',
      baseline: 'DIRECT_SERVICE_INVOCATION',
    },
    notCovered: [OTHER],
    createdAt: at,
    beforeReset: false,
  });
}
