import { z } from 'zod';

import { DEFAULT_LIMITS } from './constants';
import {
  ClassifierRuleId,
  Confidence,
  ExecutionKind,
  ExecutionMode,
  ExecutorKind,
  FailureClass,
  FallbackReason,
  GenSource,
  Severity,
  TestCategory,
  TestRunStatus,
  TreatmentKind,
  VerificationAssertionId,
  VerifyResult,
} from './enums';
import {
  JsonObjectSchema,
  JsonValueSchema,
  jsonByteLength,
  storedText,
  utf8ByteLength,
} from './json';

// Domain contracts (design 3.5.2, 3.7.7, 3.8, 5.2). Every object is strict:
// unknown properties are rejected, never stripped. Stored contracts (TestCase,
// ExecutionResult, AutopsyReport) only admit values PostgreSQL stores unchanged (Property 8):
// storable text, and integers within the `integer` column range.

export const Id = z.uuid();
export const IsoDateTime = z.iso.datetime();
/** Largest value of a PostgreSQL `integer` column. */
export const PG_INT_MAX = 2_147_483_647;
const NonNegativeInt = z.number().int().min(0).max(PG_INT_MAX);

/** Expected outcome, computed only by Outcome_Rules (Req 8.12, 14.8). */
export const ExpectedOutcome = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('REJECT_CLIENT_ERROR'),
      statusMin: z.literal(400),
      statusMax: z.literal(499),
    })
    .strict(),
  z.object({ kind: z.literal('NO_SERVER_ERROR') }).strict(),
]);
export type ExpectedOutcome = z.infer<typeof ExpectedOutcome>;

/** Stored TestCase payload: a JSON object of at most 4096 UTF-8 bytes. */
export const TestCasePayload = JsonObjectSchema.refine(
  (payload) => jsonByteLength(payload) <= DEFAULT_LIMITS.testCasePayloadMaxBytes,
  { message: `payload exceeds ${DEFAULT_LIMITS.testCasePayloadMaxBytes} bytes` },
);

export const TestCase = z
  .object({
    id: Id,
    ordinal: z.number().int().min(1).max(DEFAULT_LIMITS.testCasesMax),
    name: storedText(80, 1),
    category: TestCategory,
    payload: TestCasePayload,
    purpose: storedText(240),
    securityConcern: storedText(240),
    expectedOutcome: ExpectedOutcome,
    source: GenSource,
    aiNote: storedText(300).optional(), // shown as "AI NOTE (UNTRUSTED)", never read by the Classifier
  })
  .strict();
export type TestCase = z.infer<typeof TestCase>;

export const ExecutionResultMeta = z
  .object({
    executorKind: ExecutorKind,
    executionMode: ExecutionMode,
    matchedVulnerabilityId: storedText(64).nullable(), // column varchar(64)
    treatmentState: TreatmentKind,
    treatmentVersion: NonNegativeInt,
    resetEpoch: NonNegativeInt,
  })
  .strict();
export type ExecutionResultMeta = z.infer<typeof ExecutionResultMeta>;

export const ExecutionResult = z
  .object({
    id: Id,
    examinationId: Id.nullable(),
    testCaseId: Id.nullable(),
    kind: ExecutionKind,
    status: z.number().int().min(100).max(599),
    body: storedText(DEFAULT_LIMITS.responseBodyMaxBytes),
    bodyTruncated: z.boolean(),
    headers: z.record(storedText(), storedText()), // allowlist: content-type only in the Demo_Lab
    latencyMs: z.number().min(0),
    flatline: z.boolean(),
    stackTrace: storedText(DEFAULT_LIMITS.stackTraceMaxBytes).nullable(), // synthetic, sanitized
    meta: ExecutionResultMeta,
    createdAt: IsoDateTime,
  })
  .strict();
export type ExecutionResult = z.infer<typeof ExecutionResult>;

/** Derived view over Examination columns; it has no table (design 3.5.2). */
export const TestRun = z
  .object({
    examinationId: Id,
    plannedCount: NonNegativeInt,
    executedCount: NonNegativeInt,
    notExecutedCount: NonNegativeInt,
    status: TestRunStatus,
    startedAt: IsoDateTime,
    finishedAt: IsoDateTime.nullable(),
  })
  .strict();
export type TestRun = z.infer<typeof TestRun>;

export const FindingActual = z
  .object({
    status: z.number().int().min(100).max(599),
    bodyExcerpt: z.string().max(1024),
  })
  .strict();
export type FindingActual = z.infer<typeof FindingActual>;

/** Persisted Finding (design 5.2). One per executed adversarial TestCase. */
export const Finding = z
  .object({
    id: Id,
    examinationId: Id,
    testCaseId: Id,
    resultId: Id,
    failureClass: FailureClass,
    ruleId: ClassifierRuleId,
    severity: Severity,
    confidence: Confidence,
    justification: z.string().max(300),
    expected: ExpectedOutcome,
    actual: FindingActual,
    deterministicObservation: z.string().max(600),
    aiInterpretation: z.string().max(800).nullable(),
    isPrimary: z.boolean(),
    resetEpoch: NonNegativeInt,
    createdAt: IsoDateTime,
  })
  .strict();
export type Finding = z.infer<typeof Finding>;

export const AutopsyCodeExample = z
  .object({
    before: storedText(2000),
    after: storedText(2000),
    isExactPatch: z.boolean(),
  })
  .strict();

/** Stored AutopsyReport (design 3.7.7). Serialized size at most 16 KB. */
export const AutopsyReport = z
  .object({
    probableRootCause: storedText(600),
    evidence: z.array(storedText(300)).max(6),
    interpretation: storedText(800),
    severity: Severity,
    confidence: Confidence,
    remediation: storedText(800),
    codeExample: AutopsyCodeExample.optional(),
    forensicCommentary: storedText(400),
    source: GenSource,
    fallbackReason: FallbackReason.nullable(),
  })
  .strict()
  .refine(
    (report) => utf8ByteLength(JSON.stringify(report)) <= DEFAULT_LIMITS.autopsyReportMaxBytes,
    { message: `report exceeds ${DEFAULT_LIMITS.autopsyReportMaxBytes} bytes` },
  );
export type AutopsyReport = z.infer<typeof AutopsyReport>;

export const VerificationAssertion = z
  .object({
    id: VerificationAssertionId,
    expected: z.string().max(300),
    observed: z.string().max(300),
    passed: z.boolean(),
  })
  .strict();
export type VerificationAssertion = z.infer<typeof VerificationAssertion>;

/** Execution_Mode of the before and after evidence of a Verify Cure attempt (Req 37.5). */
export const VerificationExecutionModes = z
  .object({
    before: ExecutionMode,
    replay: ExecutionMode,
    baseline: ExecutionMode,
  })
  .strict();
export type VerificationExecutionModes = z.infer<typeof VerificationExecutionModes>;

/** Treatment_State that was active for an attempt (Req 19.6), taken from the replay meta. */
export const TreatmentSnapshot = z
  .object({
    state: TreatmentKind,
    version: NonNegativeInt,
    resetEpoch: NonNegativeInt,
  })
  .strict();
export type TreatmentSnapshot = z.infer<typeof TreatmentSnapshot>;

/** Persisted VerificationAttempt (design 3.8, 5.2). */
export const VerificationAttempt = z
  .object({
    id: Id,
    findingId: Id,
    patientId: Id,
    result: VerifyResult,
    assertions: z.array(VerificationAssertion).min(1).max(6),
    beforeResultId: Id,
    replayResultId: Id,
    baselineResultId: Id,
    executionModes: VerificationExecutionModes,
    treatmentSnapshot: TreatmentSnapshot,
    createdAt: IsoDateTime,
  })
  .strict();
export type VerificationAttempt = z.infer<typeof VerificationAttempt>;

const BodyPath = z.string().min(1).max(120); // dot path into the response body, e.g. 'user.username'

/**
 * One body check of an Expected_Baseline (design 3.5.6). `path` is a dot path into the
 * response body. Variants:
 *   `{ path, equals }`            the value equals a fixed JSON value, e.g. `{ path: 'status', equals: 'ok' }`
 *   `{ path, isType }`            the value has a JSON type, e.g. `loginToken` is a string
 *   `{ path, equalsPayloadPath }` the value equals the value sent at a dot path of the request payload
 */
export const BodyAssertion = z.union([
  z.object({ path: BodyPath, equals: JsonValueSchema }).strict(),
  z.object({ path: BodyPath, isType: z.enum(['string', 'number', 'boolean']) }).strict(),
  z.object({ path: BodyPath, equalsPayloadPath: BodyPath }).strict(),
]);
export type BodyAssertion = z.infer<typeof BodyAssertion>;

export const ExpectedBaseline = z
  .object({
    status: z.number().int().min(100).max(599),
    contentType: z.string().max(120),
    bodyAssertions: z.array(BodyAssertion).max(20),
  })
  .strict();
export type ExpectedBaseline = z.infer<typeof ExpectedBaseline>;

/** Synthetic source context shown in the Autopsy code comparison. */
export const SourceContext = z
  .object({
    fileName: z.string().max(200),
    language: z.literal('typescript'),
    before: z.string().max(4000),
    after: z.string().max(4000),
  })
  .strict();
export type SourceContext = z.infer<typeof SourceContext>;
