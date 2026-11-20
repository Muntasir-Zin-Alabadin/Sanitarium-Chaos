import type { z } from 'zod';

import {
  ALLOWED_ERROR_STATUSES,
  ApplyTreatmentResponse,
  AutopsyReport,
  AutopsyView,
  ERROR_STATUS,
  ErrorEnvelope,
  ExaminationSummary,
  ExaminationView,
  ExecutionResult,
  ExpectedOutcome,
  Finding,
  FindingDetailView,
  FindingView,
  HealthLiveView,
  HealthReadyView,
  NotCoveredView,
  PG_INT_MAX,
  PatientDetail,
  PatientView,
  ResetPatientResponse,
  SessionView,
  TestCase,
  TestRun,
  VerificationAttempt,
  VerificationView,
  VerifyCureResponse,
  labelForExecutionMode,
} from './index';

// Valid UUIDs (version 4, RFC 9562 variant).
const uuid = (n: number): string => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const at = '2026-11-19T10:00:00.000Z';

const rejectClientError = { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 } as const;

const executionResult = {
  id: uuid(1),
  examinationId: uuid(2),
  testCaseId: uuid(3),
  kind: 'ADVERSARIAL',
  status: 500,
  body: '{"error":"INTERNAL"}',
  bodyTruncated: false,
  headers: { 'content-type': 'application/json' },
  latencyMs: 1.5,
  flatline: true,
  stackTrace: 'SyntheticError: at LedgerService.transfer',
  meta: {
    executorKind: 'DEMO_LAB',
    executionMode: 'DIRECT_SERVICE_INVOCATION',
    matchedVulnerabilityId: 'LEDGER_NEGATIVE_AMOUNT',
    treatmentState: 'VULNERABLE',
    treatmentVersion: 0,
    resetEpoch: 0,
  },
  createdAt: at,
};

const testCase = {
  id: uuid(3),
  ordinal: 1,
  name: 'Negative amount',
  category: 'NEGATIVE_VALUE',
  payload: { fromAccount: 'SYN-ACC-1', toAccount: 'SYN-ACC-2', amount: -5 },
  purpose: 'Send a negative number',
  securityConcern: 'Range validation',
  expectedOutcome: rejectClientError,
  source: 'DETERMINISTIC_FALLBACK',
};

const finding = {
  id: uuid(4),
  examinationId: uuid(2),
  testCaseId: uuid(3),
  resultId: uuid(1),
  failureClass: 'UNEXPECTED_CRASH',
  ruleId: 'C1',
  severity: 'HIGH',
  confidence: 'HIGH',
  justification: 'Unhandled server error observed (status 500).',
  expected: rejectClientError,
  actual: { status: 500, bodyExcerpt: '{"error":"INTERNAL"}' },
  deterministicObservation: 'Expected a 4xx rejection, observed 500.',
  aiInterpretation: null,
  isPrimary: true,
  resetEpoch: 0,
  createdAt: at,
};

const autopsyReport = {
  probableRootCause: 'The amount is not range-checked before the ledger update.',
  evidence: ['status 500 for amount -5'],
  interpretation: 'Rule-based report.',
  severity: 'HIGH',
  confidence: 'HIGH',
  remediation: 'Reject amounts below 0.01 with a 400.',
  codeExample: {
    before: 'transfer(dto)',
    after: 'validate(dto); transfer(dto)',
    isExactPatch: true,
  },
  forensicCommentary: 'The ledger patient flatlined on a negative amount.',
  source: 'DETERMINISTIC_FALLBACK',
  fallbackReason: 'NOT_CONFIGURED',
};

const autopsyView = { id: uuid(5), findingId: uuid(4), report: autopsyReport, createdAt: at };

const findingView = {
  id: uuid(4),
  examinationId: uuid(2),
  testCaseId: uuid(3),
  resultId: uuid(1),
  failureClass: 'UNEXPECTED_CRASH',
  ruleId: 'C1',
  severity: 'HIGH',
  confidence: 'HIGH',
  justification: 'Unhandled server error observed (status 500).',
  expected: rejectClientError,
  actual: { status: 500, bodyExcerpt: '{"error":"INTERNAL"}' },
  deterministicObservation: 'Expected a 4xx rejection, observed 500.',
  isPrimary: true,
  resetEpoch: 0,
  beforeReset: false,
  autopsy: autopsyView,
};

const assertions = [
  { id: 'REPLAY_STATUS', expected: '400', observed: '400', passed: true },
  { id: 'STATE_STABLE', expected: '1', observed: '1', passed: true },
];
const executionModes = {
  before: 'DIRECT_SERVICE_INVOCATION',
  replay: 'DIRECT_SERVICE_INVOCATION',
  baseline: 'DIRECT_SERVICE_INVOCATION',
};
const treatmentSnapshot = { state: 'TREATED', version: 1, resetEpoch: 0 };

const verificationAttempt = {
  id: uuid(6),
  findingId: uuid(4),
  patientId: uuid(7),
  result: 'PASS',
  assertions,
  beforeResultId: uuid(1),
  replayResultId: uuid(8),
  baselineResultId: uuid(9),
  executionModes,
  treatmentSnapshot,
  createdAt: at,
};

const verificationView = {
  id: uuid(6),
  findingId: uuid(4),
  result: 'PASS',
  assertions,
  before: executionResult,
  after: {
    replay: { ...executionResult, id: uuid(8), status: 400, flatline: false },
    baseline: { ...executionResult, id: uuid(9), kind: 'VERIFY_BASELINE', status: 200 },
  },
  treatmentSnapshot,
  executionModes,
  notCovered: [],
  createdAt: at,
  beforeReset: false,
};

const treatmentView = {
  state: 'VULNERABLE',
  version: 0,
  resetEpoch: 0,
  treatmentTitle: 'Validate transfer amount',
  resolves: 'Negative amount crashes the transfer',
};

const patientView = {
  id: uuid(7),
  seedKey: 'LEDGER_TRANSFER',
  label: 'Ledger/Transfer',
  method: 'POST',
  route: '/ledger/transfer',
  framework: 'NestJS',
  expectedBaseline: {
    status: 200,
    contentType: 'application/json',
    bodyAssertions: [{ path: 'status', equals: 'ok' }],
  },
  baselinePayload: { fromAccount: 'SYN-ACC-1', toAccount: 'SYN-ACC-2', amount: 10 },
  treatment: treatmentView,
};

const sessionView = {
  sessionId: uuid(10),
  createdAt: at,
  expiresAt: at,
  created: true,
  patients: [patientView, { ...patientView, id: uuid(11) }, { ...patientView, id: uuid(12) }],
  quota: { executionsRemaining: 300, windowResetsAt: at },
};

const examinationView = {
  id: uuid(2),
  patientId: uuid(7),
  status: 'COMPLETED',
  resetEpoch: 0,
  startedAt: at,
  finishedAt: at,
  generation: { source: 'DETERMINISTIC_FALLBACK', fallbackReason: 'NOT_CONFIGURED', discards: [] },
  plannedCount: 1,
  executedCount: 1,
  notExecutedCount: 0,
  baseline: { ...executionResult, id: uuid(13), testCaseId: null, kind: 'BASELINE', status: 200 },
  testCases: [testCase],
  results: [executionResult],
  findings: [findingView],
};

const examinationSummary = {
  id: uuid(2),
  patientId: uuid(7),
  status: 'COMPLETED',
  resetEpoch: 0,
  startedAt: at,
  plannedCount: 9,
  executedCount: 9,
  notExecutedCount: 0,
};

const errorEnvelope = {
  error: {
    code: 'RATE_LIMITED',
    message: 'Execution quota exhausted.',
    limit: {
      scope: 'session',
      name: 'session_execution_quota',
      store: 'database',
      limit: 300,
      windowSeconds: 86400,
      remaining: 0,
      resetsAt: at,
    },
    retryAfterSeconds: 30,
  },
  requestId: 'req-1',
};

const cases: ReadonlyArray<[string, z.ZodType, Record<string, unknown>]> = [
  ['ExpectedOutcome (REJECT_CLIENT_ERROR)', ExpectedOutcome, rejectClientError],
  ['ExpectedOutcome (NO_SERVER_ERROR)', ExpectedOutcome, { kind: 'NO_SERVER_ERROR' }],
  ['TestCase', TestCase, testCase],
  ['ExecutionResult', ExecutionResult, executionResult],
  [
    'TestRun',
    TestRun,
    {
      examinationId: uuid(2),
      plannedCount: 9,
      executedCount: 9,
      notExecutedCount: 0,
      status: 'COMPLETED',
      startedAt: at,
      finishedAt: null,
    },
  ],
  ['Finding', Finding, finding],
  ['AutopsyReport', AutopsyReport, autopsyReport],
  ['VerificationAttempt', VerificationAttempt, verificationAttempt],
  ['AutopsyView', AutopsyView, autopsyView],
  ['FindingView', FindingView, findingView],
  ['FindingDetailView', FindingDetailView, { ...findingView, verifications: [verificationView] }],
  ['VerificationView', VerificationView, verificationView],
  ['NotCoveredView', NotCoveredView, { result: 'NOT_COVERED', explanation: 'Not the primary.' }],
  ['VerifyCureResponse', VerifyCureResponse, verificationView],
  ['PatientView', PatientView, patientView],
  [
    'PatientDetail',
    PatientDetail,
    {
      ...patientView,
      sourceContext: {
        fileName: 'ledger.service.ts',
        language: 'typescript',
        before: 'a',
        after: 'b',
      },
    },
  ],
  ['SessionView', SessionView, sessionView],
  ['ExaminationView', ExaminationView, examinationView],
  ['ExaminationSummary', ExaminationSummary, examinationSummary],
  [
    'ApplyTreatmentResponse',
    ApplyTreatmentResponse,
    { alreadyApplied: false, treatment: treatmentView },
  ],
  [
    'ResetPatientResponse',
    ResetPatientResponse,
    {
      alreadyInitial: false,
      treatment: treatmentView,
      resetEvent: {
        id: uuid(14),
        createdAt: at,
        previousState: 'TREATED',
        previousVersion: 1,
        previousResetEpoch: 0,
      },
    },
  ],
  ['HealthLiveView', HealthLiveView, { status: 'ok' }],
  ['HealthReadyView', HealthReadyView, { status: 'ready', migrationHead: '0001_init' }],
  ['ErrorEnvelope', ErrorEnvelope, errorEnvelope],
];

describe.each(cases)('%s', (_name, schema, valid) => {
  it('accepts a valid example', () => {
    const result = schema.safeParse(valid);
    expect(result.error?.issues).toBeUndefined();
    expect(result.success).toBe(true);
  });

  it('rejects an unknown property', () => {
    expect(schema.safeParse({ ...valid, unexpected: true }).success).toBe(false);
  });
});

describe('nested strictness and limits', () => {
  it('rejects an unknown property inside ExecutionResult.meta', () => {
    const bad = { ...executionResult, meta: { ...executionResult.meta, extra: 1 } };
    expect(ExecutionResult.safeParse(bad).success).toBe(false);
  });

  it('rejects an expected outcome supplied with extra keys', () => {
    expect(ExpectedOutcome.safeParse({ kind: 'NO_SERVER_ERROR', statusMin: 400 }).success).toBe(
      false,
    );
  });

  it('rejects a TestCase payload above 4096 bytes', () => {
    const payload = { field: 'x'.repeat(4096) };
    expect(TestCase.safeParse({ ...testCase, payload }).success).toBe(false);
  });

  it('requires exactly three Patients in a SessionView', () => {
    const bad = { ...sessionView, patients: sessionView.patients.slice(0, 2) };
    expect(SessionView.safeParse(bad).success).toBe(false);
  });

  it('accepts an INTERNAL_ERROR envelope with a generic message', () => {
    const envelope = {
      error: { code: 'INTERNAL_ERROR', message: 'Internal error.' },
      requestId: 'r',
    };
    expect(ErrorEnvelope.safeParse(envelope).success).toBe(true);
  });
});

describe('ERROR_STATUS', () => {
  it('maps INTERNAL_ERROR to 500', () => {
    expect(ERROR_STATUS.INTERNAL_ERROR).toBe(500);
  });

  it('uses only the allowed error statuses', () => {
    const allowed: readonly number[] = ALLOWED_ERROR_STATUSES;
    for (const status of Object.values(ERROR_STATUS)) {
      expect(allowed).toContain(status);
    }
  });
});

describe('labelForExecutionMode', () => {
  it.each([
    ['DIRECT_SERVICE_INVOCATION', 'CONTROLLED IN-PROCESS SIMULATION'],
    ['IN_PROCESS_HTTP_INJECTION', 'IN-PROCESS HTTP INJECTION (NO NETWORK)'],
    ['EXTERNAL_HTTP', 'EXTERNAL HTTP REQUEST'],
  ])('labels %s', (mode, label) => {
    expect(labelForExecutionMode(mode)).toBe(label);
  });

  it.each([['SOMETHING_ELSE'], [''], ['toString'], ['direct_service_invocation']])(
    'labels unknown mode %p as unknown',
    (mode) => {
      expect(labelForExecutionMode(mode)).toBe('EXECUTION MODE UNKNOWN');
    },
  );

  it('labels a missing mode as unknown', () => {
    expect(labelForExecutionMode(undefined)).toBe('EXECUTION MODE UNKNOWN');
    expect(labelForExecutionMode(null)).toBe('EXECUTION MODE UNKNOWN');
    expect(labelForExecutionMode()).toBe('EXECUTION MODE UNKNOWN');
  });
});

describe('stored contracts admit only storable values (Property 8)', () => {
  it('rejects text PostgreSQL cannot store unchanged', () => {
    expect(TestCase.safeParse({ ...testCase, name: 'a\u0000' }).success).toBe(false);
    expect(TestCase.safeParse({ ...testCase, payload: { k: '\ud800' } }).success).toBe(false);
    expect(ExecutionResult.safeParse({ ...executionResult, body: '\udc00' }).success).toBe(false);
    expect(AutopsyReport.safeParse({ ...autopsyReport, evidence: ['\u0000'] }).success).toBe(false);
  });

  it('bounds matchedVulnerabilityId by its varchar(64) column', () => {
    const withId = (id: string) => ({
      ...executionResult,
      meta: { ...executionResult.meta, matchedVulnerabilityId: id },
    });
    expect(ExecutionResult.safeParse(withId('V'.repeat(64))).success).toBe(true);
    expect(ExecutionResult.safeParse(withId('V'.repeat(65))).success).toBe(false);
  });

  it('bounds counters by the integer column range', () => {
    const withVersion = (treatmentVersion: number) => ({
      ...executionResult,
      meta: { ...executionResult.meta, treatmentVersion },
    });
    expect(ExecutionResult.safeParse(withVersion(PG_INT_MAX)).success).toBe(true);
    expect(ExecutionResult.safeParse(withVersion(PG_INT_MAX + 1)).success).toBe(false);
  });
});
