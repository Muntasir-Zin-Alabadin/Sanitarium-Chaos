import {
  EKG_RESET_TEXT,
  deriveEkgState,
  ekgAriaLabel,
  ekgPointForStatus,
  type EkgExamination,
  type EkgResult,
  type EkgVerification,
} from './index';

const T0 = '2026-11-21T10:00:00.000Z';
const T1 = '2026-11-21T10:01:00.000Z';
const T2 = '2026-11-21T10:02:00.000Z';
const T3 = '2026-11-21T10:03:00.000Z';

const result = (status: number, at = T0, treatmentVersion = 0): EkgResult => ({
  status,
  flatline: status >= 500,
  createdAt: at,
  meta: { treatmentVersion },
});

/** Baseline 200, a 500 flatline and a 400 rejection; the crash is a non-VALID_REJECTION finding. */
const crashed = (resetEpoch = 0): EkgExamination => ({
  resetEpoch,
  baseline: result(200),
  results: [result(500), result(400)],
  findings: [{ failureClass: 'UNEXPECTED_CRASH' }, { failureClass: 'VALID_REJECTION' }],
});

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

  it('is ADVERSE for anomalies without a current flatline', () => {
    // Treatment version 1 is newer than the flatline's version 0, so the flatline is stale.
    const adverse = deriveEkgState({
      treatment: { version: 1, resetEpoch: 0 },
      examination: crashed(),
    });
    expect(adverse.state).toBe('ADVERSE');
    expect(adverse.text).toBe('ANOMALIES RECORDED');
  });

  it('is STABLE when every finding is a valid rejection', () => {
    const stable = deriveEkgState({
      treatment: { version: 0, resetEpoch: 0 },
      examination: {
        resetEpoch: 0,
        baseline: result(200),
        results: [result(400)],
        findings: [{ failureClass: 'VALID_REJECTION' }],
      },
    });
    expect(stable.state).toBe('STABLE');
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
    ).toBe('ADVERSE');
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
    expect(ekgAriaLabel('Ledger', flat)).toBe('Ledger patient: flatline recorded');
  });
});
