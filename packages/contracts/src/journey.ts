import type { EkgReading } from './ekg';
import type { ExaminationStatus, SeedKey, VerifyResult } from './enums';
import type { Finding, TreatmentSnapshot } from './schemas';
import type { TreatmentView } from './views';

// Journey step derived only from recorded data (design 4.3.4.2, Req 27.21, 27.22, 27.34 to
// 27.38). Pure: no clock, no randomness, no I/O. Inputs are structural subsets of the contract
// types, so views can be passed as they are.

export type JourneyStep = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type JourneyAction =
  | 'START_EXAMINATION'
  | 'CONTINUE_EXAMINATION'
  | 'NEW_EXAMINATION'
  | 'AUTOPSY'
  | 'APPLY_TREATMENT'
  | 'VERIFY_CURE'
  | 'RESET_PATIENT';

/** One recorded Verification_Attempt (a VerificationView fits). */
export interface JourneyAttempt {
  readonly findingId: string;
  readonly result: VerifyResult;
  readonly createdAt: string;
  readonly treatmentSnapshot: Pick<TreatmentSnapshot, 'state' | 'version' | 'resetEpoch'>;
}

export interface JourneyInput {
  /** Latest terminal Examination of the Patient, or null. Read only when its resetEpoch equals the current one. */
  readonly latestTerminal: {
    readonly status: Exclude<ExaminationStatus, 'RUNNING'>;
    readonly resetEpoch: number;
    readonly findings: readonly Pick<Finding, 'id' | 'isPrimary' | 'failureClass'>[];
  } | null;
  /** True when an AutopsyReport exists for the primary finding. */
  readonly primaryAutopsyExists: boolean;
  /** Recorded Verification_Attempts of the latest terminal Examination's findings (NOT_COVERED creates none). */
  readonly verifications: readonly JourneyAttempt[];
  readonly treatment: Pick<TreatmentView, 'state' | 'version' | 'resetEpoch'>;
  /** EKG reading of the same latest terminal Examination (27.34). */
  readonly ekg: Pick<EkgReading, 'state'>;
  /** PRIMARY_UNTREATED_IS_CRASH[seedKey]. */
  readonly primaryIsCrash: boolean;
  /** True while the latest Examination of the Patient is RUNNING. */
  readonly running: boolean;
}

export interface JourneyView {
  readonly step: JourneyStep;
  /** "Crash found" or "Finding recorded" for step 3. */
  readonly label: string;
  /** For example "Step 3 of 7: Crash found". */
  readonly text: string;
  readonly action: JourneyAction;
  /** Equals input.running. */
  readonly actionDisabled: boolean;
}

/** Total number of journey steps shown in the Journey_Step_Bar. */
export const JOURNEY_STEP_COUNT = 7;

/**
 * Step-3 label source per seed (design 4.3.4.2): `primaryVulnerability.untreated.status >= 500`
 * and no `untreatedPassThrough`. A backend seed-registry test asserts this rule for every seed.
 */
export const PRIMARY_UNTREATED_IS_CRASH: Readonly<Record<SeedKey, boolean>> = {
  AUTH_LOGIN: true,
  LEDGER_TRANSFER: true,
  PROFILE_UPDATE: false,
};

function view(
  step: JourneyStep,
  label: string,
  action: JourneyAction,
  running: boolean,
): JourneyView {
  return {
    step,
    label,
    text: `Step ${step} of ${JOURNEY_STEP_COUNT}: ${label}`,
    action,
    actionDisabled: running,
  };
}

/** Latest attempt for `findingId` under the current treatment (createdAt order, ties keep input order). */
function latestAttemptSinceTreatment(
  input: JourneyInput,
  findingId: string,
): JourneyAttempt | undefined {
  const { treatment } = input;
  return input.verifications
    .map((attempt, index) => ({ attempt, index, at: Date.parse(attempt.createdAt) }))
    .filter(
      ({ attempt }) =>
        attempt.findingId === findingId &&
        attempt.treatmentSnapshot.state === 'TREATED' &&
        attempt.treatmentSnapshot.version === treatment.version &&
        attempt.treatmentSnapshot.resetEpoch === treatment.resetEpoch,
    )
    .sort((a, b) => a.at - b.at || a.index - b.index)
    .at(-1)?.attempt;
}

/**
 * Journey step from recorded data only: the first row of the design 4.3.4.2 table, checked from
 * row 7 down to row 1, whose condition holds; the residual row otherwise.
 */
export function deriveJourneyStep(input: JourneyInput): JourneyView {
  const { latestTerminal, treatment, running } = input;
  const current = latestTerminal !== null && latestTerminal.resetEpoch === treatment.resetEpoch;
  const primary = current
    ? latestTerminal.findings.find((f) => f.isPrimary && f.failureClass !== 'VALID_REJECTION')
    : undefined;
  const latest = primary === undefined ? undefined : latestAttemptSinceTreatment(input, primary.id);

  // Row 7.
  if (input.ekg.state === 'RECOVERED') return view(7, 'Recovered', 'RESET_PATIENT', running);
  // Row 6.
  if (primary !== undefined && latest?.result === 'FAIL') {
    return view(6, 'Verify', 'VERIFY_CURE', running);
  }
  // Row 5.
  if (treatment.state === 'TREATED' && primary !== undefined && latest === undefined) {
    return view(5, 'Treat', 'VERIFY_CURE', running);
  }
  // Row 4.
  if (primary !== undefined && input.primaryAutopsyExists && treatment.state === 'VULNERABLE') {
    return view(4, 'Autopsy', 'APPLY_TREATMENT', running);
  }
  // Row 3.
  if (primary !== undefined && !input.primaryAutopsyExists) {
    return view(3, input.primaryIsCrash ? 'Crash found' : 'Finding recorded', 'AUTOPSY', running);
  }
  // Row 2.
  if (current && primary === undefined) {
    const action =
      latestTerminal.status === 'BASELINE_FAILED' ? 'CONTINUE_EXAMINATION' : 'NEW_EXAMINATION';
    return view(2, 'Examine', action, running);
  }
  // Row 1.
  if (!current) return view(1, 'Admit', 'START_EXAMINATION', running);
  // Residual row R.
  return view(6, 'Verify', 'VERIFY_CURE', running);
}
