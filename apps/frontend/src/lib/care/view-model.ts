import {
  labelForExecutionMode,
  labelForGenSource,
  type ApplyTreatmentResponse,
  type AutopsyReport,
  type AutopsyView,
  type ExaminationView,
  type ExecutionResult,
  type FindingView,
  type NotCoveredView,
  type ResetPatientResponse,
  type TreatmentSnapshot,
  type TreatmentView,
  type VerificationAssertionId,
  type VerificationView,
  type VerifyCureResponse,
  type VerifyResult,
} from '@sanitarium/contracts';
import { FALLBACK_REASON_TEXT, latencyText, type Tone } from '@/lib/examination/view-model';

// Pure view-model functions for the Autopsy panel, the treatment controls, the reset
// control and the Verify Cure panel (design 4.3.3; Req 15.8, 17, 18.7, 18.8, 18.11, 19.5,
// 19.6, 37.5). Every value comes from recorded Backend responses, never a client-only flag.

export const APPLY_TREATMENT_LABEL = 'APPLY RECOMMENDED TREATMENT';
export const NOT_COVERED_LABEL = 'NOT COVERED BY THIS TREATMENT';
export const BEFORE_RESET_LABEL = 'BEFORE RESET';
export const AI_NOTE_LABEL = 'AI NOTE (UNTRUSTED)';

/** Under an AI-generated Autopsy interpretation (Req 15.5, 16.5). */
export const AUTOPSY_AI_NOTICE =
  'Written by the Gemini model from a sanitized copy of the evidence. Treat it as untrusted text; the deterministic observation is the recorded result.';

/** Req 18.8: a PASS covers only the tested payload; no claim about the whole endpoint. */
export const VERIFY_SCOPE_NOTICE =
  'A PASS covers only the tested payload. It says nothing about other payloads or other weaknesses of this endpoint.';

/** Req 17.5: simulated patch in the controlled Demo_Lab; no developer source file is edited. */
export const SIMULATED_PATCH_NOTICE =
  'Simulated patch in the controlled Demo_Lab. It changes only this patient’s Treatment_State; no developer source file is edited.';

/** Req 17.1, 17.12: shown on every finding other than the Primary_Vulnerability. */
export const NOT_RESOLVED_TEXT = 'The recommended treatment does not resolve this finding.';

/** Req 19.5: shown after a reset changed the Treatment_State. */
export const RESET_HISTORY_NOTICE =
  'Reset recorded. History was preserved: earlier Examinations, findings, autopsies and Verify Cure attempts stay visible, marked BEFORE RESET.';

export const RESET_ALREADY_INITIAL_NOTICE =
  'The patient was already in its initial vulnerable state. Nothing changed.';

/**
 * Req 19.5: an item (finding or Verify Cure attempt) is BEFORE RESET exactly when its
 * recorded reset epoch is below the Patient's current reset epoch (Property 37, task 2.31).
 */
export function isBeforeReset(itemResetEpoch: number, currentResetEpoch: number): boolean {
  return itemResetEpoch < currentResetEpoch;
}

/** The finding of the Patient's Primary_Vulnerability in this Examination, if recorded. */
export function primaryFinding(view: ExaminationView | null): FindingView | null {
  return view?.findings.find((f) => f.isPrimary) ?? null;
}

/** A valid rejection is not a weakness: it gets no Autopsy (backend 400 NOT_APPLICABLE). */
export function autopsyAvailable(finding: FindingView): boolean {
  return finding.failureClass !== 'VALID_REJECTION';
}

/** Req 17.1: the treatment control only for the primary finding, once its Autopsy exists. */
export function showApplyTreatment(finding: FindingView, autopsy: AutopsyView | null): boolean {
  return finding.isPrimary && autopsy !== null;
}

export interface TreatmentCopy {
  title: string;
  /** Names the single weakness the treatment resolves (Req 17.11). */
  resolvesText: string;
  stateText: string;
  active: boolean;
}

export function treatmentCopy(treatment: TreatmentView): TreatmentCopy {
  return {
    title: treatment.treatmentTitle,
    resolvesText: `Resolves one weakness only: ${treatment.resolves}. Other findings stay unresolved.`,
    stateText: `Treatment state: ${treatment.state} (version ${treatment.version})`,
    active: treatment.state === 'TREATED',
  };
}

/** Confirmation sourced from the Backend response (Req 17.4, 17.7). */
export function treatmentResultNotice(response: ApplyTreatmentResponse): string {
  return response.alreadyApplied
    ? `The treatment was already applied (version ${response.treatment.version}). Nothing changed.`
    : `Treatment applied: ${response.treatment.treatmentTitle}. Simulated patch active (version ${response.treatment.version}).`;
}

export function resetResultNotice(response: ResetPatientResponse): string {
  return response.alreadyInitial ? RESET_ALREADY_INITIAL_NOTICE : RESET_HISTORY_NOTICE;
}

export interface AutopsyDisplay {
  sourceLabel: string;
  /** Plain reason category for a fallback report (Req 9.8); null for an AI report. */
  fallbackReasonText: string | null;
  /** Heading of the interpretation block, separate from the deterministic block. */
  interpretationHeading: string;
  /** Shown under an AI interpretation only: model text is untrusted (Req 15.5, 16.5). */
  aiNotice: string | null;
  code: { before: string; after: string; exactPatch: boolean; heading: string } | null;
}

export function autopsyDisplay(report: AutopsyReport): AutopsyDisplay {
  const ai = report.source === 'AI_GENERATED';
  const code = report.codeExample;
  return {
    sourceLabel: labelForGenSource(report.source),
    fallbackReasonText:
      report.fallbackReason === null ? null : FALLBACK_REASON_TEXT[report.fallbackReason],
    interpretationHeading: ai
      ? 'AI INTERPRETATION'
      : 'INTERPRETATION (DETERMINISTIC FALLBACK, NO AI USED)',
    aiNotice: ai ? AUTOPSY_AI_NOTICE : null,
    code:
      code === undefined
        ? null
        : {
            before: code.before,
            after: code.after,
            exactPatch: code.isExactPatch,
            heading: code.isExactPatch
              ? 'Before and after code (synthetic Demo_Lab source)'
              : 'Framework suggestion (not an exact patch)',
          },
  };
}

export interface ResultDisplay {
  text: VerifyResult;
  icon: string;
  tone: Tone;
}

/** PASS / FAIL: icon plus text plus color (Req 28.2). */
export const VERIFY_RESULT_DISPLAY: Readonly<Record<VerifyResult, ResultDisplay>> = {
  PASS: { text: 'PASS', icon: '✓', tone: 'healthy' },
  FAIL: { text: 'FAIL', icon: '✕', tone: 'flatline' },
};

export const ASSERTION_NAME: Readonly<Record<VerificationAssertionId, string>> = {
  REPLAY_STATUS: 'Replay status',
  REPLAY_NO_CRASH: 'Replay without unhandled server error',
  REPLAY_BODY: 'Replay validation body',
  BASELINE_STATUS: 'Baseline status',
  BASELINE_BODY: 'Baseline response',
  STATE_STABLE: 'Treatment unchanged during the check',
};

export interface EvidenceDisplay {
  key: 'before' | 'replay' | 'baseline';
  heading: string;
  status: string;
  flatline: boolean;
  /** `labelForExecutionMode` of the mode recorded for this evidence (Req 37.5). */
  modeLabel: string;
  /** "Latency: 0.04 ms (in-process)": the recorded value, suffix from the recorded mode. */
  latencyText: string;
  treatmentText: string;
  /** Untrusted body, rendered as text only. */
  body: string;
}

function evidence(
  key: EvidenceDisplay['key'],
  heading: string,
  result: ExecutionResult,
  mode: string,
): EvidenceDisplay {
  return {
    key,
    heading,
    status: `Status ${result.status}${result.flatline ? ' (flatline)' : ''}`,
    flatline: result.flatline,
    modeLabel: labelForExecutionMode(mode),
    latencyText: `Latency: ${latencyText(result.latencyMs, mode)}`,
    treatmentText: `Recorded under ${result.meta.treatmentState} (version ${result.meta.treatmentVersion})`,
    body: result.body,
  };
}

/** Before evidence, then the after evidence (replay and baseline), for side-by-side display. */
export function verificationEvidence(attempt: VerificationView): {
  before: EvidenceDisplay;
  after: EvidenceDisplay[];
} {
  return {
    before: evidence(
      'before',
      'Before: original finding',
      attempt.before,
      attempt.executionModes.before,
    ),
    after: [
      evidence(
        'replay',
        'After: replay of the stored payload',
        attempt.after.replay,
        attempt.executionModes.replay,
      ),
      evidence(
        'baseline',
        'After: valid baseline',
        attempt.after.baseline,
        attempt.executionModes.baseline,
      ),
    ],
  };
}

/** Req 19.6: the Treatment_State that was active when the attempt ran. */
export function treatmentSnapshotText(snapshot: TreatmentSnapshot): string {
  return `Treatment active for this attempt: ${snapshot.state} (version ${snapshot.version}, reset epoch ${snapshot.resetEpoch})`;
}

/** Newest attempt by createdAt (ties: later in the list). */
export function latestVerification(
  verifications: readonly VerificationView[],
): VerificationView | null {
  let latest: VerificationView | null = null;
  for (const attempt of verifications) {
    if (latest === null || Date.parse(attempt.createdAt) >= Date.parse(latest.createdAt)) {
      latest = attempt;
    }
  }
  return latest;
}

export function failedAssertionCount(attempt: VerificationView): number {
  return attempt.assertions.filter((a) => !a.passed).length;
}

export function isNotCovered(response: VerifyCureResponse): response is NotCoveredView {
  return response.result === 'NOT_COVERED';
}

/** Message for the single polite live region after Verify Cure. */
export function verifyAnnouncement(response: VerifyCureResponse): string {
  if (isNotCovered(response)) return `Verify Cure: ${NOT_COVERED_LABEL}`;
  if (response.result === 'PASS') return 'Verify Cure PASS for the tested payload';
  const failed = failedAssertionCount(response);
  return `Verify Cure FAIL: ${failed} ${failed === 1 ? 'assertion' : 'assertions'} failed`;
}
