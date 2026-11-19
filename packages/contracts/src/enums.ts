import { z } from 'zod';

// Enumerations shared by the Backend and the Frontend (design 3.5.2, 5.2).

export const SeedKey = z.enum(['AUTH_LOGIN', 'LEDGER_TRANSFER', 'PROFILE_UPDATE']);
export type SeedKey = z.infer<typeof SeedKey>;

export const TestCategory = z.enum([
  'MISSING_REQUIRED',
  'NULL_VALUE',
  'TYPE_MISMATCH',
  'NEGATIVE_VALUE',
  'BOUNDARY_VALUE',
  'NESTED_OBJECT',
  'OVERSIZED_INPUT',
  'MASS_ASSIGNMENT',
  'SQL_CANARY',
]);
export type TestCategory = z.infer<typeof TestCategory>;

export const FailureClass = z.enum([
  'VALID_REJECTION',
  'UNEXPECTED_CRASH',
  'IMPROPER_VALIDATION',
  'SUSPICIOUS_ACCEPTANCE',
  'POTENTIAL_SECURITY_ISSUE',
]);
export type FailureClass = z.infer<typeof FailureClass>;

/** Recorded Execution_Mode (Req 37.1). Only DIRECT_SERVICE_INVOCATION is used in P0. */
export const ExecutionMode = z.enum([
  'DIRECT_SERVICE_INVOCATION',
  'IN_PROCESS_HTTP_INJECTION',
  'EXTERNAL_HTTP',
]);
export type ExecutionMode = z.infer<typeof ExecutionMode>;

export const ExecutorKind = z.enum(['DEMO_LAB', 'EXTERNAL_HTTP']);
export type ExecutorKind = z.infer<typeof ExecutorKind>;

export const ExecutionKind = z.enum([
  'BASELINE',
  'ADVERSARIAL',
  'VERIFY_REPLAY',
  'VERIFY_BASELINE',
]);
export type ExecutionKind = z.infer<typeof ExecutionKind>;

/** Source of one TestCase or one AutopsyReport. */
export const GenSource = z.enum(['AI_GENERATED', 'DETERMINISTIC_FALLBACK']);
export type GenSource = z.infer<typeof GenSource>;

/** Source of a whole Examination's test set: a mix is possible after top-up (design 3.7.3). */
export const GenerationSource = z.enum(['AI_GENERATED', 'DETERMINISTIC_FALLBACK', 'MIXED']);
export type GenerationSource = z.infer<typeof GenerationSource>;

/** Fallback reason categories (Req 9.8, amendment A-6). */
export const FallbackReason = z.enum([
  'TIMEOUT',
  'INVALID_OUTPUT',
  'RATE_LIMIT',
  'NOT_CONFIGURED',
  'TIME_BUDGET',
  'PROVIDER_ERROR',
]);
export type FallbackReason = z.infer<typeof FallbackReason>;

export const TreatmentKind = z.enum(['VULNERABLE', 'TREATED']);
export type TreatmentKind = z.infer<typeof TreatmentKind>;

export const ExaminationStatus = z.enum([
  'RUNNING',
  'COMPLETED',
  'BASELINE_FAILED',
  'INTERRUPTED',
  'ABORTED_TIMEOUT',
]);
export type ExaminationStatus = z.infer<typeof ExaminationStatus>;

export const TestRunStatus = z.enum(['COMPLETED', 'ABORTED_TIMEOUT', 'INTERRUPTED']);
export type TestRunStatus = z.infer<typeof TestRunStatus>;

export const Severity = z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH']);
export type Severity = z.infer<typeof Severity>;

export const Confidence = z.enum(['LOW', 'MEDIUM', 'HIGH']);
export type Confidence = z.infer<typeof Confidence>;

/** Classifier rule ids (design 3.5.5). */
export const ClassifierRuleId = z.enum(['S1', 'S2', 'C1', 'C2', 'C3', 'C4', 'C5']);
export type ClassifierRuleId = z.infer<typeof ClassifierRuleId>;

export const VerifyResult = z.enum(['PASS', 'FAIL']);
export type VerifyResult = z.infer<typeof VerifyResult>;

/** Verify Cure assertion ids A1 to A6 (design 3.8). */
export const VerificationAssertionId = z.enum([
  'REPLAY_STATUS',
  'REPLAY_NO_CRASH',
  'REPLAY_BODY',
  'BASELINE_STATUS',
  'BASELINE_BODY',
  'STATE_STABLE',
]);
export type VerificationAssertionId = z.infer<typeof VerificationAssertionId>;

export const HttpMethod = z.enum(['POST', 'PATCH']);
export type HttpMethod = z.infer<typeof HttpMethod>;
