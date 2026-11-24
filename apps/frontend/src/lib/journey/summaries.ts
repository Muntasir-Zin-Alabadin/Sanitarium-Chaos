import type {
  EkgState,
  ExaminationView,
  FailureClass,
  JourneyAction,
  JourneyView,
  TreatmentView,
  VerificationView,
} from '@sanitarium/contracts';
import { failedAssertionCount, latestVerification, primaryFinding } from '@/lib/care/view-model';

// Step action panel copy (design 4.3.9.2, Req 27.23, 27.34). Every summary is a template over
// recorded data; values are rendered as text nodes. Copy rules: "potential" for
// POTENTIAL_SECURITY_ISSUE, "unhandled server error observed" for UNEXPECTED_CRASH, nothing is
// called secure, and no claim goes beyond the tested payload.

export const PRIMARY_KEY_LABEL: Readonly<Record<JourneyAction, string>> = {
  START_EXAMINATION: 'START EXAMINATION',
  CONTINUE_EXAMINATION: 'CONTINUE EXAMINATION',
  NEW_EXAMINATION: 'NEW EXAMINATION',
  AUTOPSY: 'PERFORM AUTOPSY',
  APPLY_TREATMENT: 'APPLY RECOMMENDED TREATMENT',
  VERIFY_CURE: 'VERIFY CURE',
  RESET_PATIENT: 'RESET PATIENT',
};

export const EXAMINATION_IN_PROGRESS = 'EXAMINATION IN PROGRESS';

/** Label of the pressed primary key while its request runs (shown with `aria-busy`). */
export const BUSY_KEY_LABEL: Readonly<Record<Exclude<JourneyAction, 'RESET_PATIENT'>, string>> = {
  START_EXAMINATION: 'EXAMINING…',
  CONTINUE_EXAMINATION: 'EXAMINING…',
  NEW_EXAMINATION: 'EXAMINING…',
  AUTOPSY: 'PERFORMING AUTOPSY…',
  APPLY_TREATMENT: 'APPLYING TREATMENT…',
  VERIFY_CURE: 'VERIFYING…',
};

/** Hints shown while the Treatment and Verify Cure sections do not apply yet. */
export const TREATMENT_LOCKED_HINT = 'Treatment unlocks after the autopsy report is ready.';
export const VERIFY_LOCKED_HINT = 'Verify Cure unlocks after a treatment is applied.';

/**
 * What the primary key does next, as one sentence after the summary (design 4.3.9.2).
 * `primaryClass` is the recorded Failure_Class of the primary finding, if any.
 */
export function nextStepText(action: JourneyAction, primaryClass: FailureClass | null): string {
  const key = PRIMARY_KEY_LABEL[action];
  switch (action) {
    case 'START_EXAMINATION':
      return `Next: ${key} to run the baseline and the adversarial tests.`;
    case 'CONTINUE_EXAMINATION':
      return `Next: ${key} to run the adversarial tests after the baseline mismatch.`;
    case 'NEW_EXAMINATION':
      return `Next: ${key} to run the tests again.`;
    case 'AUTOPSY':
      return primaryClass === 'UNEXPECTED_CRASH'
        ? `Next: ${key} to see why it crashed.`
        : `Next: ${key} to see why this finding was recorded.`;
    case 'APPLY_TREATMENT':
      return `Next: ${key} to apply the simulated patch for this one weakness.`;
    case 'VERIFY_CURE':
      return `Next: ${key} to replay the stored payload and the valid baseline.`;
    case 'RESET_PATIENT':
      return `Next: ${key} to return the Patient to its initial state; history is preserved.`;
  }
}

export interface SummarySources {
  readonly journey: Pick<JourneyView, 'step'>;
  /** The latest terminal Examination the journey was derived from. */
  readonly terminalView: ExaminationView | null;
  /** EKG state of that Examination (`buildJourneyInput(...).ekg.state`). */
  readonly ekgState: EkgState;
  readonly treatment: TreatmentView;
  /** Verify Cure attempts of the terminal Examination's findings. */
  readonly verifications: readonly VerificationView[];
}

/** "1 anomaly", "2 anomalies": singular by count. */
function counted(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

const FINDING_PHRASE: Readonly<Record<Exclude<FailureClass, 'VALID_REJECTION'>, string>> = {
  UNEXPECTED_CRASH: 'Unhandled server error observed',
  POTENTIAL_SECURITY_ISSUE: 'Potential security issue recorded',
  IMPROPER_VALIDATION: 'Improper validation recorded',
  SUSPICIOUS_ACCEPTANCE: 'Suspicious acceptance recorded',
};

const NOT_REPRODUCED = 'the tested payloads did not reproduce the primary weakness.';

function stepTwo(view: ExaminationView | null, ekgState: EkgState): string {
  if (view === null) return `The last examination recorded no anomalies, and ${NOT_REPRODUCED}`;
  const counts = `${counted(view.executedCount, 'test', 'tests')} completed and ${view.notExecutedCount} not executed`;
  switch (view.status) {
    case 'BASELINE_FAILED':
      return 'The baseline request did not match the expected response, so the examination paused before any adversarial test.';
    case 'INTERRUPTED':
      return `The last examination was interrupted with ${counts}, and ${NOT_REPRODUCED}`;
    case 'ABORTED_TIMEOUT':
      return `The last examination reached its time limit with ${counts}, and ${NOT_REPRODUCED}`;
    default:
      break;
  }
  if (ekgState === 'FLATLINE') {
    return 'Unhandled server error observed in the last examination, outside the primary weakness.';
  }
  const anomalies = view.findings.filter((f) => f.failureClass !== 'VALID_REJECTION').length;
  if (ekgState === 'ADVERSE' && anomalies > 0) {
    return `The last examination recorded ${counted(anomalies, 'anomaly', 'anomalies')}, and ${NOT_REPRODUCED}`;
  }
  return `The last examination recorded no anomalies, and ${NOT_REPRODUCED}`;
}

/** Latest primary attempt under the current treatment (the row 6 condition of 4.3.4.2). */
function latestPrimaryAttempt(
  primaryId: string,
  treatment: TreatmentView,
  verifications: readonly VerificationView[],
): VerificationView | null {
  return latestVerification(
    verifications.filter(
      (a) =>
        a.findingId === primaryId &&
        a.treatmentSnapshot.state === 'TREATED' &&
        a.treatmentSnapshot.version === treatment.version &&
        a.treatmentSnapshot.resetEpoch === treatment.resetEpoch,
    ),
  );
}

/** The one summary sentence of the step action panel (design 4.3.9.2 table). */
export function journeySummary(sources: SummarySources): string {
  const { journey, terminalView, ekgState, treatment, verifications } = sources;
  const primary = primaryFinding(terminalView);
  const testName =
    terminalView?.testCases.find((t) => t.id === primary?.testCaseId)?.name ?? 'unnamed test';
  switch (journey.step) {
    case 1:
      return 'No examination is recorded for this Patient since admission or the last reset.';
    case 2:
      return stepTwo(terminalView, ekgState);
    case 3: {
      const failureClass = primary?.failureClass ?? 'UNEXPECTED_CRASH';
      const phrase =
        failureClass === 'VALID_REJECTION'
          ? FINDING_PHRASE.UNEXPECTED_CRASH
          : FINDING_PHRASE[failureClass];
      return `${phrase}: test "${testName}" returned status ${primary?.actual.status ?? 'unknown'}.`;
    }
    case 4:
      return `The autopsy report for test "${testName}" is ready and recommends the simulated patch "${treatment.treatmentTitle}".`;
    case 5:
      return `The simulated patch "${treatment.treatmentTitle}" is applied and resolves only this weakness: ${treatment.resolves}.`;
    case 6: {
      const latest =
        primary === null ? null : latestPrimaryAttempt(primary.id, treatment, verifications);
      if (latest !== null && latest.result === 'FAIL') {
        return `The latest Verify Cure attempt failed ${failedAssertionCount(latest)} of ${latest.assertions.length} assertions for the tested payload.`;
      }
      return 'The latest Verify Cure attempt passed, but newer telemetry is recorded, so verify the tested payload again.';
    }
    case 7:
      return 'Verify Cure passed for the tested payload; findings not covered by this treatment stay as recorded.';
  }
}
