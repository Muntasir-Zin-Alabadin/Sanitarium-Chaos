import { PRIMARY_UNTREATED_IS_CRASH, deriveJourneyStep, type JourneyInput } from './index';

// Table tests for design 4.3.4.2, one per row.

const PRIMARY = { id: 'f-primary', isPrimary: true, failureClass: 'UNEXPECTED_CRASH' } as const;
const OTHER = { id: 'f-other', isPrimary: false, failureClass: 'IMPROPER_VALIDATION' } as const;

const base: JourneyInput = {
  latestTerminal: { status: 'COMPLETED', resetEpoch: 0, findings: [PRIMARY, OTHER] },
  primaryAutopsyExists: false,
  verifications: [],
  treatment: { state: 'VULNERABLE', version: 0, resetEpoch: 0 },
  ekg: { state: 'FLATLINE' },
  primaryIsCrash: true,
  running: false,
};

const treated: JourneyInput = {
  ...base,
  primaryAutopsyExists: true,
  treatment: { state: 'TREATED', version: 1, resetEpoch: 0 },
};

const attempt = (result: 'PASS' | 'FAIL', minute: number, version = 1) => ({
  findingId: PRIMARY.id,
  result,
  createdAt: new Date(Date.UTC(2026, 10, 22, 10, minute)).toISOString(),
  treatmentSnapshot: { state: 'TREATED' as const, version, resetEpoch: 0 },
});

describe('deriveJourneyStep', () => {
  it('row 1: no terminal Examination gives Admit', () => {
    const v = deriveJourneyStep({ ...base, latestTerminal: null, ekg: { state: 'IDLE' } });
    expect(v).toEqual({
      step: 1,
      label: 'Admit',
      text: 'Step 1 of 7: Admit',
      action: 'START_EXAMINATION',
      actionDisabled: false,
    });
  });

  it('row 1: an Examination from before an effective reset gives Admit', () => {
    const v = deriveJourneyStep({
      ...base,
      treatment: { state: 'VULNERABLE', version: 2, resetEpoch: 1 },
      ekg: { state: 'IDLE' },
    });
    expect(v.step).toBe(1);
  });

  it('row 2: no primary finding gives Examine with a new Examination', () => {
    const v = deriveJourneyStep({
      ...base,
      latestTerminal: { status: 'COMPLETED', resetEpoch: 0, findings: [OTHER] },
      ekg: { state: 'ADVERSE' },
    });
    expect(v).toMatchObject({ step: 2, text: 'Step 2 of 7: Examine', action: 'NEW_EXAMINATION' });
  });

  it('row 2: BASELINE_FAILED gives CONTINUE_EXAMINATION', () => {
    const v = deriveJourneyStep({
      ...base,
      latestTerminal: { status: 'BASELINE_FAILED', resetEpoch: 0, findings: [] },
      ekg: { state: 'STABLE' },
    });
    expect(v).toMatchObject({ step: 2, action: 'CONTINUE_EXAMINATION' });
  });

  it('row 2: a treated primary rejected correctly is not a primary finding', () => {
    const v = deriveJourneyStep({
      ...base,
      latestTerminal: {
        status: 'COMPLETED',
        resetEpoch: 0,
        findings: [{ ...PRIMARY, failureClass: 'VALID_REJECTION' }],
      },
    });
    expect(v.step).toBe(2);
  });

  it.each([
    ['AUTH_LOGIN', 'Crash found'],
    ['LEDGER_TRANSFER', 'Crash found'],
    ['PROFILE_UPDATE', 'Finding recorded'],
  ] as const)('row 3: %s reads "%s"', (seedKey, label) => {
    const v = deriveJourneyStep({ ...base, primaryIsCrash: PRIMARY_UNTREATED_IS_CRASH[seedKey] });
    expect(v).toMatchObject({ step: 3, label, text: `Step 3 of 7: ${label}`, action: 'AUTOPSY' });
  });

  it('row 4: autopsy recorded and untreated gives APPLY_TREATMENT', () => {
    const v = deriveJourneyStep({ ...base, primaryAutopsyExists: true });
    expect(v).toMatchObject({ step: 4, label: 'Autopsy', action: 'APPLY_TREATMENT' });
  });

  it('row 5: treated with no attempt since treatment gives VERIFY_CURE', () => {
    const stale = attempt('FAIL', 1, 0);
    const v = deriveJourneyStep({ ...treated, verifications: [stale] });
    expect(v).toMatchObject({ step: 5, label: 'Treat', action: 'VERIFY_CURE' });
  });

  it('row 6: the latest attempt since treatment is FAIL', () => {
    const v = deriveJourneyStep({
      ...treated,
      verifications: [attempt('FAIL', 5), attempt('PASS', 2)],
    });
    expect(v).toMatchObject({ step: 6, label: 'Verify', action: 'VERIFY_CURE' });
  });

  it('row 7: RECOVERED gives RESET_PATIENT', () => {
    const v = deriveJourneyStep({
      ...treated,
      verifications: [attempt('PASS', 3)],
      ekg: { state: 'RECOVERED' },
    });
    expect(v).toMatchObject({ step: 7, label: 'Recovered', action: 'RESET_PATIENT' });
  });

  it('residual row: treated, latest attempt PASS, not RECOVERED gives Verify', () => {
    const v = deriveJourneyStep({ ...treated, verifications: [attempt('PASS', 3)] });
    expect(v).toMatchObject({ step: 6, label: 'Verify', action: 'VERIFY_CURE' });
  });

  it('a NOT_COVERED Verify Cure (no attempt row) and a no-op reset leave the step unchanged', () => {
    const before = deriveJourneyStep(treated);
    // NOT_COVERED records no attempt; a no-op reset changes no input.
    expect(deriveJourneyStep({ ...treated, verifications: [] })).toEqual(before);
    expect(deriveJourneyStep({ ...treated, treatment: { ...treated.treatment } })).toEqual(before);
  });

  it('running changes only actionDisabled', () => {
    for (const input of [base, treated, { ...base, latestTerminal: null }]) {
      const idle = deriveJourneyStep(input);
      expect(deriveJourneyStep({ ...input, running: true })).toEqual({
        ...idle,
        actionDisabled: true,
      });
    }
  });
});
