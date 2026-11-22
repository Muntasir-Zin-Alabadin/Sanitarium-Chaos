import type { VerifyResult } from './enums';
import type { ExecutionResult, ExecutionResultMeta, Finding, TreatmentSnapshot } from './schemas';
import type { TreatmentView } from './views';

// EKG telemetry derived only from recorded data (design 4.3.4, Req 29.1 to 29.4).
// Pure: no clock, no randomness, no I/O. Inputs are structural subsets of the contract types,
// so an ExaminationView, VerificationView and TreatmentView can be passed as they are.

export const EKG_STATES = ['IDLE', 'RECOVERED', 'FLATLINE', 'ADVERSE', 'STABLE'] as const;
export type EkgState = (typeof EKG_STATES)[number];

/** Visible text per state (design 4.3.4). */
export const EKG_TEXT: Readonly<Record<EkgState, string>> = {
  IDLE: 'NO TELEMETRY RECORDED',
  RECOVERED: 'CURE VERIFIED FOR THE TESTED PAYLOAD',
  FLATLINE: 'FLATLINE RECORDED',
  ADVERSE: 'ANOMALIES RECORDED',
  STABLE: 'NO ANOMALIES IN LAST EXAMINATION',
};

/** IDLE text when a reset is newer than every recorded result. */
export const EKG_RESET_TEXT = 'RESET, NO NEW TELEMETRY';

/** The fields of a recorded ExecutionResult the EKG reads. */
export type EkgResult = Pick<ExecutionResult, 'status' | 'flatline' | 'createdAt'> & {
  readonly meta: Pick<ExecutionResultMeta, 'treatmentVersion'>;
};

/** A recorded Examination result; the id links it to its finding (`resultId`). */
export type EkgExamResult = EkgResult & Pick<ExecutionResult, 'id'>;

/** The latest Examination of the Patient (an ExaminationView fits). */
export interface EkgExamination {
  readonly resetEpoch: number;
  readonly baseline?: EkgExamResult | undefined;
  /** Adversarial results in recorded order. */
  readonly results: readonly EkgExamResult[];
  readonly findings: readonly Pick<Finding, 'failureClass' | 'resultId'>[];
}

/** One recorded Verify Cure attempt (a VerificationView fits). */
export interface EkgVerification {
  readonly result: VerifyResult;
  readonly createdAt: string;
  readonly treatmentSnapshot: Pick<TreatmentSnapshot, 'version' | 'resetEpoch'>;
  readonly after: { readonly replay: EkgResult; readonly baseline: EkgResult };
}

export interface EkgInput {
  /** Current treatment epochs of the Patient (version and reset epoch). */
  readonly treatment: Pick<TreatmentView, 'version' | 'resetEpoch'>;
  readonly examination: EkgExamination | null;
  /** Verify Cure attempts of the latest Examination's findings, any order. */
  readonly verifications?: readonly EkgVerification[];
}

/** Waveform segment kind by status class: 2xx pulse, 4xx small notch, 5xx flat line. */
export type EkgPointKind = 'PULSE' | 'NOTCH' | 'FLAT' | 'NEUTRAL';

export interface EkgPoint {
  readonly kind: EkgPointKind;
  /** Relative deflection: 1 pulse, -0.3 notch, 0 flat or neutral. */
  readonly amplitude: number;
  readonly status: number;
  /**
   * True when a recorded finding of this result has a class other than VALID_REJECTION
   * (design 4.3.4, A-15). Verify Cure points are always false. The bedside rhythm uses it
   * only to place pauses; it never changes the point's own template.
   */
  readonly anomalous: boolean;
}

export interface EkgReading {
  readonly state: EkgState;
  /** 'RESET' only for the IDLE variant "RESET, NO NEW TELEMETRY". */
  readonly note: 'RESET' | null;
  readonly text: string;
  /** Empty when IDLE: no waveform activity without recorded telemetry (Req 29.4). */
  readonly waveform: readonly EkgPoint[];
}

export const NOTCH_AMPLITUDE = -0.3;

/** One waveform point for a recorded status code. 1xx and 3xx (unused in P0) stay level. */
export function ekgPointForStatus(status: number, anomalous = false): EkgPoint {
  if (status >= 200 && status <= 299) return { kind: 'PULSE', amplitude: 1, status, anomalous };
  if (status >= 400 && status <= 499) {
    return { kind: 'NOTCH', amplitude: NOTCH_AMPLITUDE, status, anomalous };
  }
  if (status >= 500 && status <= 599) return { kind: 'FLAT', amplitude: 0, status, anomalous };
  return { kind: 'NEUTRAL', amplitude: 0, status, anomalous };
}

function examinationResults(examination: EkgExamination | null): EkgExamResult[] {
  if (examination === null) return [];
  return examination.baseline === undefined
    ? [...examination.results]
    : [examination.baseline, ...examination.results];
}

/** Attempts in recorded order (createdAt ascending; ties keep input order). */
function orderedAttempts(verifications: readonly EkgVerification[]): EkgVerification[] {
  return verifications
    .map((attempt, index) => ({ attempt, index, at: Date.parse(attempt.createdAt) }))
    .sort((a, b) => a.at - b.at || a.index - b.index)
    .map((entry) => entry.attempt);
}

/**
 * RECOVERED (design 4.3.4 row 2): the latest attempt is PASS, it is newer than every recorded
 * flatline (Examination results and Verify Cure replays), and the Treatment_State has not
 * changed since it ran (same version and reset epoch).
 */
function isRecovered(
  treatment: EkgInput['treatment'],
  results: readonly EkgResult[],
  attempts: readonly EkgVerification[],
): boolean {
  const latest = attempts.at(-1);
  if (latest === undefined || latest.result !== 'PASS') return false;
  if (
    latest.treatmentSnapshot.version !== treatment.version ||
    latest.treatmentSnapshot.resetEpoch !== treatment.resetEpoch
  ) {
    return false;
  }
  const at = Date.parse(latest.createdAt);
  const flatlines = [...results, ...attempts.map((a) => a.after.replay)].filter((r) => r.flatline);
  return flatlines.every((r) => Date.parse(r.createdAt) < at);
}

function reading(state: EkgState, waveform: readonly EkgPoint[]): EkgReading {
  return { state, note: null, text: EKG_TEXT[state], waveform };
}

/**
 * EKG state, text and waveform from recorded data only, evaluated in the order of
 * design 4.3.4: IDLE (or the reset variant), RECOVERED, FLATLINE, ADVERSE, STABLE.
 */
export function deriveEkgState(input: EkgInput): EkgReading {
  const { treatment, examination } = input;
  const attempts = orderedAttempts(input.verifications ?? []);
  const results = examinationResults(examination);

  // 1. IDLE: no recorded ExecutionResults at all.
  if (results.length === 0 && attempts.length === 0) return reading('IDLE', []);
  // 1b. IDLE, reset variant: every recorded item is from an earlier reset epoch.
  const examBeforeReset = examination === null || examination.resetEpoch < treatment.resetEpoch;
  const attemptsBeforeReset = attempts.every(
    (a) => a.treatmentSnapshot.resetEpoch < treatment.resetEpoch,
  );
  if (examBeforeReset && attemptsBeforeReset) {
    return { state: 'IDLE', note: 'RESET', text: EKG_RESET_TEXT, waveform: [] };
  }

  const anomalousIds = new Set(
    (examination?.findings ?? [])
      .filter((f) => f.failureClass !== 'VALID_REJECTION')
      .map((f) => f.resultId),
  );
  const waveform = [
    ...results.map((r) => ekgPointForStatus(r.status, anomalousIds.has(r.id))),
    ...attempts.flatMap((a) => [
      ekgPointForStatus(a.after.replay.status),
      ekgPointForStatus(a.after.baseline.status),
    ]),
  ];

  // 2. RECOVERED.
  if (isRecovered(treatment, results, attempts)) return reading('RECOVERED', waveform);
  // 3. FLATLINE: a recorded flatline in the current reset epoch. Only a newer Verify Cure PASS
  //    (row 2) clears it; a newer treatment alone does not (Req 29.2, user decision
  //    2026-11-21). Flatlines from an earlier reset epoch do not count. The treatment version
  //    is not used here: Reset also increments it, so the reset epoch is the boundary.
  const examFlatline =
    examination !== null &&
    examination.resetEpoch >= treatment.resetEpoch &&
    results.some((r) => r.flatline);
  const replayFlatline = attempts.some(
    (a) => a.treatmentSnapshot.resetEpoch >= treatment.resetEpoch && a.after.replay.flatline,
  );
  if (examFlatline || replayFlatline) return reading('FLATLINE', waveform);
  // 4. ADVERSE: the latest Examination has any non-VALID_REJECTION finding.
  if (examination?.findings.some((f) => f.failureClass !== 'VALID_REJECTION')) {
    return reading('ADVERSE', waveform);
  }
  // 5. STABLE.
  return reading('STABLE', waveform);
}

/** Monitor text shown with every IDLE reading (Req 29.4, A-15). */
export const LEADS_NOT_CONNECTED = 'LEADS NOT CONNECTED';
/** Alarm text shown while FLATLINE (Req 29.15). */
export const NO_PULSE = 'NO PULSE';

/**
 * Text alternative for an EKG (design 4.3.5, 4.3.5.1), e.g. "Ledger patient: flatline
 * recorded, no pulse". IDLE (both variants) adds ", leads not connected"; FLATLINE adds
 * ", no pulse".
 */
export function ekgAriaLabel(
  patientName: string,
  ekg: Pick<EkgReading, 'text'> & { readonly state?: EkgState },
): string {
  const suffix =
    ekg.state === 'IDLE'
      ? `, ${LEADS_NOT_CONNECTED.toLowerCase()}`
      : ekg.state === 'FLATLINE'
        ? `, ${NO_PULSE.toLowerCase()}`
        : '';
  return `${patientName} patient: ${ekg.text.toLowerCase()}${suffix}`;
}
