import { z } from 'zod';

import { DEFAULT_LIMITS } from './constants';
import {
  ExaminationStatus,
  FallbackReason,
  GenerationSource,
  HttpMethod,
  SeedKey,
  TreatmentKind,
  VerifyResult,
} from './enums';
import { JsonObjectSchema } from './json';
import {
  AutopsyReport,
  ExecutionResult,
  ExpectedBaseline,
  Finding,
  Id,
  IsoDateTime,
  SourceContext,
  TestCase,
  TreatmentSnapshot,
  VerificationAssertion,
  VerificationExecutionModes,
} from './schemas';

// API response DTOs (design 4.1). The Frontend parses every response with these.

const NonNegativeInt = z.number().int().min(0);

export const TreatmentView = z
  .object({
    state: TreatmentKind,
    version: NonNegativeInt,
    resetEpoch: NonNegativeInt,
    treatmentTitle: z.string().max(120),
    resolves: z.string().max(240), // names the single weakness the treatment resolves
  })
  .strict();
export type TreatmentView = z.infer<typeof TreatmentView>;

export const PatientView = z
  .object({
    id: Id,
    seedKey: SeedKey,
    label: z.string().max(80),
    method: HttpMethod,
    route: z.string().max(120),
    framework: z.string().max(32),
    expectedBaseline: ExpectedBaseline,
    baselinePayload: JsonObjectSchema,
    treatment: TreatmentView,
    latestExaminationId: Id.optional(),
    // Examinations of this Patient deleted by retention (keep the newest 10, design 5.4,
    // Req 25.5). Optional so a Frontend built against an older Backend still parses.
    deletedHistoryCount: NonNegativeInt.optional(),
  })
  .strict();
export type PatientView = z.infer<typeof PatientView>;

export const SessionQuotaView = z
  .object({
    executionsRemaining: NonNegativeInt,
    windowResetsAt: IsoDateTime,
  })
  .strict();

export const SessionView = z
  .object({
    sessionId: Id,
    createdAt: IsoDateTime,
    expiresAt: IsoDateTime,
    created: z.boolean(),
    patients: z.array(PatientView).length(DEFAULT_LIMITS.demoLabPatientsPerSession),
    quota: SessionQuotaView,
  })
  .strict();
export type SessionView = z.infer<typeof SessionView>;

export const AutopsyView = z
  .object({
    id: Id,
    findingId: Id,
    report: AutopsyReport,
    createdAt: IsoDateTime,
  })
  .strict();
export type AutopsyView = z.infer<typeof AutopsyView>;

export const FindingView = Finding.omit({ createdAt: true, aiInterpretation: true })
  .extend({
    aiInterpretation: z.string().max(800).optional(),
    beforeReset: z.boolean(),
    autopsy: AutopsyView.optional(),
  })
  .strict();
export type FindingView = z.infer<typeof FindingView>;

export const GenerationDiscard = z
  .object({
    ordinal: z.number().int().min(0).optional(),
    reason: z.string().max(80),
  })
  .strict();

export const GenerationView = z
  .object({
    source: GenerationSource,
    fallbackReason: FallbackReason.optional(),
    discards: z.array(GenerationDiscard).max(20),
  })
  .strict();
export type GenerationView = z.infer<typeof GenerationView>;

export const ExaminationView = z
  .object({
    id: Id,
    patientId: Id,
    status: ExaminationStatus,
    resetEpoch: NonNegativeInt,
    startedAt: IsoDateTime,
    finishedAt: IsoDateTime.optional(),
    abortReason: z.string().max(80).optional(),
    // Absent until test generation ran: a RUNNING snapshot (202) or BASELINE_FAILED.
    generation: GenerationView.optional(),
    plannedCount: NonNegativeInt,
    executedCount: NonNegativeInt,
    notExecutedCount: NonNegativeInt,
    // Absent only in a RUNNING snapshot taken before the Baseline_Test was persisted.
    baseline: ExecutionResult.optional(),
    testCases: z.array(TestCase).max(DEFAULT_LIMITS.testCasesMax),
    results: z.array(ExecutionResult).max(DEFAULT_LIMITS.testCasesMax),
    findings: z.array(FindingView).max(DEFAULT_LIMITS.testCasesMax),
  })
  .strict();
export type ExaminationView = z.infer<typeof ExaminationView>;

export const ExaminationSummary = z
  .object({
    id: Id,
    patientId: Id,
    status: ExaminationStatus,
    resetEpoch: NonNegativeInt,
    startedAt: IsoDateTime,
    finishedAt: IsoDateTime.optional(),
    generationSource: GenerationSource.optional(),
    plannedCount: NonNegativeInt,
    executedCount: NonNegativeInt,
    notExecutedCount: NonNegativeInt,
  })
  .strict();
export type ExaminationSummary = z.infer<typeof ExaminationSummary>;

/** `GET /patients/:patientId`: the PatientView plus the synthetic source context. */
export const PatientDetail = PatientView.extend({
  sourceContext: SourceContext,
}).strict();
export type PatientDetail = z.infer<typeof PatientDetail>;

export const VerificationView = z
  .object({
    id: Id,
    findingId: Id,
    result: VerifyResult,
    assertions: z.array(VerificationAssertion).min(1).max(6),
    before: ExecutionResult,
    after: z.object({ replay: ExecutionResult, baseline: ExecutionResult }).strict(),
    treatmentSnapshot: TreatmentSnapshot,
    executionModes: VerificationExecutionModes,
    notCovered: z.array(FindingView).max(DEFAULT_LIMITS.testCasesMax),
    createdAt: IsoDateTime,
    beforeReset: z.boolean(),
  })
  .strict();
export type VerificationView = z.infer<typeof VerificationView>;

/** Verify Cure on a non-primary finding: 200, no replay, no attempt row (Req 18.12). */
export const NotCoveredView = z
  .object({
    result: z.literal('NOT_COVERED'),
    explanation: z.string().max(400),
  })
  .strict();
export type NotCoveredView = z.infer<typeof NotCoveredView>;

export const VerifyCureResponse = z.union([VerificationView, NotCoveredView]);
export type VerifyCureResponse = z.infer<typeof VerifyCureResponse>;

/** `GET /findings/:id`: the FindingView with its verification attempts. */
export const FindingDetailView = FindingView.extend({
  verifications: z.array(VerificationView),
}).strict();
export type FindingDetailView = z.infer<typeof FindingDetailView>;

export const ApplyTreatmentResponse = z
  .object({
    alreadyApplied: z.boolean(),
    treatment: TreatmentView,
  })
  .strict();
export type ApplyTreatmentResponse = z.infer<typeof ApplyTreatmentResponse>;

export const ResetEventView = z
  .object({
    id: Id,
    createdAt: IsoDateTime,
    previousState: TreatmentKind,
    previousVersion: NonNegativeInt,
    previousResetEpoch: NonNegativeInt,
  })
  .strict();
export type ResetEventView = z.infer<typeof ResetEventView>;

export const ResetPatientResponse = z
  .object({
    alreadyInitial: z.boolean(),
    treatment: TreatmentView,
    resetEvent: ResetEventView.optional(),
  })
  .strict();
export type ResetPatientResponse = z.infer<typeof ResetPatientResponse>;

export const HealthLiveView = z.object({ status: z.literal('ok') }).strict();
export type HealthLiveView = z.infer<typeof HealthLiveView>;

export const HealthReadyView = z
  .object({
    status: z.literal('ready'),
    migrationHead: z.string().max(200),
  })
  .strict();
export type HealthReadyView = z.infer<typeof HealthReadyView>;
