import {
  EKG_RESET_TEXT,
  deriveEkgState,
  ekgAriaLabel,
  ekgPointForStatus,
  type EkgExamResult,
  type EkgExamination,
  type EkgVerification,
} from './index';

const T0 = '2026-11-21T10:00:00.000Z';
const T1 = '2026-11-21T10:01:00.000Z';
const T2 = '2026-11-21T10:02:00.000Z';
const T3 = '2026-11-21T10:03:00.000Z';

let nextId = 0;
const result = (status: number, at = T0, treatmentVersion = 0): EkgExamResult => ({
  id: `result-${(nextId += 1)}`,
  status,
  flatline: status >= 500,
  createdAt: at,
  meta: { treatmentVersion },
});

/** Baseline 200, a 500 flatline and a 400 rejection; the crash is a non-VALID_REJECTION finding. */
const crashed = (resetEpoch = 0): EkgExamination => {
  const crash = result(500);
  const rejection = result(400);
  return {
    resetEpoch,
    baseline: result(200),
    results: [crash, rejection],
    findings: [
      { failureClass: 'UNEXPECTED_CRASH', resultId: crash.id },
      { failureClass: 'VALID_REJECTION', resultId: rejection.id },
    ],
  };
};

const attempt = (
  outcome: 'PASS' | 'FAIL',
  at: string,
  version: number,
  resetEpoch = 0,
): EkgVerification => ({
  result: outcome,
  createdAt: at,
  treatmentSnapshot: { version, resetEpoch },
  after: {
    replay: result(outcome === 'PASS' ? 400 : 500, at, version),
    baseline: result(200, at, version),
  },
});

describe('deriveEkgState states (design 4.3.4 order)', () => {
  it('is IDLE with no recorded results and draws no waveform', () => {
    const idle = deriveEkgState({ treatment: { version: 0, resetEpoch: 0 }, examination: null });
    expect(idle).toEqual({
      state: 'IDLE',
      note: null,
      text: 'NO TELEMETRY RECORDED',
      waveform: [],
    });
    const empty = deriveEkgState({
      treatment: { version: 0, resetEpoch: 0 },
      examination: { resetEpoch: 0, results: [], findings: [] },
    });
    expect(empty.state).toBe('IDLE');
  });

  it('is IDLE with the reset note when the reset is newer than every result', () => {
    const reset = deriveEkgState({
      treatment: { version: 2, resetEpoch: 1 },
      examination: crashed(0),
      verifications: [attempt('PASS', T3, 1, 0)],
    });
    expect(reset).toEqual({ state: 'IDLE', note: 'RESET', text: EKG_RESET_TEXT, waveform: [] });
  });

  it('is RECOVERED when the latest attempt after the latest flatline is PASS', () => {
    const recovered = deriveEkgState({
      treatment: { version: 1, resetEpoch: 0 },
      examination: crashed(),
      verifications: [attempt('PASS', T3, 1), attempt('FAIL', T2, 0)],
    });
    expect(recovered.state).toBe('RECOVERED');
    expect(recovered.text).toBe('CURE VERIFIED FOR THE TESTED PAYLOAD');
    // Examination results, then attempts in recorded order (FAIL at T2, PASS at T3).
    expect(recovered.waveform.map((p) => p.kind)).toEqual([
      'PULSE',
      'FLAT',
      'NOTCH',
      'FLAT',
      'PULSE',
      'NOTCH',
      'PULSE',
    ]);
  });

  it('is FLATLINE for a recorded flatline under the current treatment', () => {
    const flat = deriveEkgState({
      treatment: { version: 0, resetEpoch: 0 },
      examination: crashed(),
    });
    expect(flat.state).toBe('FLATLINE');
    expect(flat.text).toBe('FLATLINE RECORDED');
  });

  it('is ADVERSE for anomalies without a flatline in the current reset epoch', () => {
    const accepted = result(201);
    const adverse = deriveEkgState({
      treatment: { version: 0, resetEpoch: 0 },
      examination: {
        resetEpoch: 0,
        baseline: result(200),
        results: [accepted, result(400)],
        findings: [{ failureClass: 'SUSPICIOUS_ACCEPTANCE', resultId: accepted.id }],
      },
    });
    expect(adverse.state).toBe('ADVERSE');
    expect(adverse.text).toBe('ANOMALIES RECORDED');
    // Only the result with a non-VALID_REJECTION finding is anomalous (design 4.3.4, A-15).
    expect(adverse.waveform.map((p) => p.anomalous)).toEqual([false, true, false]);
  });

  it('is STABLE when every finding is a valid rejection', () => {
    const rejected = result(400);
    const stable = deriveEkgState({
      treatment: { version: 0, resetEpoch: 0 },
      examination: {
        resetEpoch: 0,
        baseline: result(200),
        results: [rejected],
        findings: [{ failureClass: 'VALID_REJECTION', resultId: rejected.id }],
      },
    });
    expect(stable.state).toBe('STABLE');
    expect(stable.waveform.every((p) => !p.anomalous)).toBe(true);
    expect(stable.text).toBe('NO ANOMALIES IN LAST EXAMINATION');
    expect(stable.waveform.map((p) => p.kind)).toEqual(['PULSE', 'NOTCH']);
  });
});

describe('deriveEkgState ordering edge cases', () => {
  it('is FLATLINE when a flatline is recorded after a PASS attempt', () => {
    const later: EkgExamination = { ...crashed(), results: [result(500, T3, 1)] };
    const state = deriveEkgState({
      treatment: { version: 1, resetEpoch: 0 },
      examination: later,
      verifications: [attempt('PASS', T2, 1)],
    }).state;
    expect(state).toBe('FLATLINE');
  });

  it('is not RECOVERED when the latest attempt is before the latest flatline', () => {
    const flatAtT2: EkgExamination = { ...crashed(), results: [result(500, T2, 1)] };
    const state = deriveEkgState({
      treatment: { version: 1, resetEpoch: 0 },
      examination: flatAtT2,
      verifications: [attempt('PASS', T1, 1)],
    }).state;
    expect(state).toBe('FLATLINE');
  });

  it('is not RECOVERED when the latest attempt is FAIL or the treatment changed since the PASS', () => {
    const base = { examination: crashed() };
    expect(
      deriveEkgState({
        ...base,
        treatment: { version: 1, resetEpoch: 0 },
        verifications: [attempt('PASS', T2, 1), attempt('FAIL', T3, 1)],
      }).state,
    ).toBe('FLATLINE');
    expect(
      deriveEkgState({
        ...base,
        treatment: { version: 2, resetEpoch: 0 },
        verifications: [attempt('PASS', T3, 1)],
      }).state,
    ).toBe('FLATLINE');
  });

  it('ignores the reset note once telemetry is recorded at the current reset epoch', () => {
    // Results before the reset epoch, then a FAIL attempt (replay flatline) after the reset.
    const reading = deriveEkgState({
      treatment: { version: 3, resetEpoch: 1 },
      examination: crashed(0),
      verifications: [attempt('FAIL', T3, 3, 1)],
    });
    expect(reading.note).toBeNull();
    expect(reading.state).toBe('FLATLINE');
  });
});

describe('flatline persistence (Req 29.2, user decision 2026-11-21)', () => {
  // Backend epochs: Apply Treatment increments version; an effective Reset increments both
  // version and resetEpoch.
  it('crash, then treat: stays FLATLINE until a Verify Cure PASS', () => {
    expect(
      deriveEkgState({ treatment: { version: 1, resetEpoch: 0 }, examination: crashed() }).state,
    ).toBe('FLATLINE');
  });

  it('crash, treat, Verify Cure PASS: RECOVERED', () => {
    expect(
      deriveEkgState({
        treatment: { version: 1, resetEpoch: 0 },
        examination: crashed(),
        verifications: [attempt('PASS', T2, 1)],
      }).state,
    ).toBe('RECOVERED');
  });

  it('crash, treat, PASS, then a new Examination with a crash: FLATLINE', () => {
    const second: EkgExamination = { ...crashed(), results: [result(500, T3, 1)] };
    expect(
      deriveEkgState({
        treatment: { version: 1, resetEpoch: 0 },
        examination: second,
        verifications: [attempt('PASS', T2, 1)],
      }).state,
    ).toBe('FLATLINE');
  });

  it('crash, treat, reset: IDLE reset variant', () => {
    const reading = deriveEkgState({
      treatment: { version: 2, resetEpoch: 1 },
      examination: crashed(0),
    });
    expect(reading.state).toBe('IDLE');
    expect(reading.note).toBe('RESET');
  });

  it('crash, treat, reset, then a new Examination without a crash: ADVERSE or STABLE', () => {
    const calm = (failureClass: 'VALID_REJECTION' | 'IMPROPER_VALIDATION'): EkgExamination => {
      const rejected = result(400, T3, 2);
      return {
        resetEpoch: 1,
        baseline: result(200, T3, 2),
        results: [rejected],
        findings: [{ failureClass, resultId: rejected.id }],
      };
    };
    // A FAIL replay flatline from the earlier reset epoch does not count.
    const old = [attempt('FAIL', T1, 0, 0)];
    const treatment = { version: 2, resetEpoch: 1 };
    expect(
      deriveEkgState({ treatment, examination: calm('VALID_REJECTION'), verifications: old }).state,
    ).toBe('STABLE');
    expect(
      deriveEkgState({ treatment, examination: calm('IMPROPER_VALIDATION'), verifications: old })
        .state,
    ).toBe('ADVERSE');
  });
});

describe('waveform points and text alternative', () => {
  it('maps status classes to pulse, notch and flat line', () => {
    expect(ekgPointForStatus(201).kind).toBe('PULSE');
    expect(ekgPointForStatus(422).kind).toBe('NOTCH');
    expect(ekgPointForStatus(503).kind).toBe('FLAT');
    expect(ekgPointForStatus(302).kind).toBe('NEUTRAL');
  });

  it('states the Patient state', () => {
    const flat = deriveEkgState({
      treatment: { version: 0, resetEpoch: 0 },
      examination: crashed(),
    });
    expect(ekgAriaLabel('Ledger', flat)).toBe('Ledger patient: flatline recorded, no pulse');
    const idle = deriveEkgState({ treatment: { version: 0, resetEpoch: 0 }, examination: null });
    expect(ekgAriaLabel('Auth', idle)).toBe(
      'Auth patient: no telemetry recorded, leads not connected',
    );
    expect(ekgAriaLabel('Ledger', { text: 'ANOMALIES RECORDED' })).toBe(
      'Ledger patient: anomalies recorded',
    );
  });
});
