import { completedView } from '@/lib/examination/__fixtures__/examination';
import { telemetryReading } from '@/lib/examination/view-model';
import { OTHER, PRIMARY, autopsyView, verificationView } from './__fixtures__/care';
import {
  RESET_ALREADY_INITIAL_NOTICE,
  RESET_HISTORY_NOTICE,
  SIMULATED_PATCH_NOTICE,
  VERIFY_RESULT_DISPLAY,
  VERIFY_SCOPE_NOTICE,
  autopsyDisplay,
  isBeforeReset,
  latestVerification,
  primaryFinding,
  resetResultNotice,
  showApplyTreatment,
  treatmentCopy,
  treatmentResultNotice,
  treatmentSnapshotText,
  verificationEvidence,
  verifyAnnouncement,
} from './view-model';

const treatment = {
  state: 'VULNERABLE' as const,
  version: 0,
  resetEpoch: 0,
  treatmentTitle: 'Guard the ledger transfer',
  resolves: 'Unhandled negative amount',
};

describe('BEFORE RESET and the treatment control', () => {
  it('marks an item only when its reset epoch is below the current one', () => {
    expect(isBeforeReset(0, 1)).toBe(true);
    expect(isBeforeReset(1, 1)).toBe(false);
    expect(isBeforeReset(2, 1)).toBe(false);
  });

  it('offers APPLY RECOMMENDED TREATMENT only for the primary finding once its Autopsy exists', () => {
    expect(primaryFinding(completedView())?.id).toBe(PRIMARY.id);
    expect(primaryFinding(null)).toBeNull();
    expect(showApplyTreatment(PRIMARY, null)).toBe(false);
    expect(showApplyTreatment(PRIMARY, autopsyView())).toBe(true);
    expect(showApplyTreatment(OTHER, autopsyView())).toBe(false);
  });
});

describe('treatment copy', () => {
  it('names the single weakness and calls it a simulated patch', () => {
    const copy = treatmentCopy(treatment);
    expect(copy.resolvesText).toBe(
      'Resolves one weakness only: Unhandled negative amount. Other findings stay unresolved.',
    );
    expect(SIMULATED_PATCH_NOTICE).toMatch(/^Simulated patch in the controlled Demo_Lab\./);
    expect(SIMULATED_PATCH_NOTICE).toContain('no developer source file is edited');
    expect(copy.active).toBe(false);
  });

  it('builds confirmations from the Backend response', () => {
    const treated = { ...treatment, state: 'TREATED' as const, version: 1 };
    expect(treatmentResultNotice({ alreadyApplied: false, treatment: treated })).toBe(
      'Treatment applied: Guard the ledger transfer. Simulated patch active (version 1).',
    );
    expect(treatmentResultNotice({ alreadyApplied: true, treatment: treated })).toMatch(
      /already applied/,
    );
    expect(resetResultNotice({ alreadyInitial: false, treatment })).toBe(RESET_HISTORY_NOTICE);
    expect(RESET_HISTORY_NOTICE).toContain('History was preserved');
    expect(resetResultNotice({ alreadyInitial: true, treatment })).toBe(
      RESET_ALREADY_INITIAL_NOTICE,
    );
  });
});

describe('autopsyDisplay', () => {
  it('labels a fallback report and keeps its interpretation separate', () => {
    const display = autopsyDisplay(autopsyView().report);
    expect(display.sourceLabel).toBe('DETERMINISTIC FALLBACK');
    expect(display.fallbackReasonText).toBe('not configured');
    expect(display.interpretationHeading).toBe(
      'INTERPRETATION (DETERMINISTIC FALLBACK, NO AI USED)',
    );
    expect(display.code?.exactPatch).toBe(true);
  });

  it('labels an AI report and a non-exact suggestion', () => {
    const report = autopsyView({
      source: 'AI_GENERATED',
      fallbackReason: null,
      codeExample: { before: 'a', after: 'b', isExactPatch: false },
    }).report;
    const display = autopsyDisplay(report);
    expect(display.sourceLabel).toBe('AI GENERATED');
    expect(display.fallbackReasonText).toBeNull();
    expect(display.interpretationHeading).toBe('AI INTERPRETATION');
    expect(display.code?.heading).toBe('Framework suggestion (not an exact patch)');
  });
});

describe('Verify Cure display', () => {
  it('shows PASS and FAIL with icon and text', () => {
    expect(VERIFY_RESULT_DISPLAY.PASS).toEqual({ text: 'PASS', icon: '✓', tone: 'healthy' });
    expect(VERIFY_RESULT_DISPLAY.FAIL.icon).not.toBe('');
    expect(VERIFY_SCOPE_NOTICE).toMatch(/^A PASS covers only the tested payload\./);
    expect(VERIFY_SCOPE_NOTICE.toLowerCase()).not.toContain('secure');
  });

  it('labels before, replay and baseline evidence by the recorded modes', () => {
    const attempt = verificationView('PASS');
    const modes = { ...attempt.executionModes, replay: 'EXTERNAL_HTTP' as const };
    const { before, after } = verificationEvidence({ ...attempt, executionModes: modes });
    expect(before.modeLabel).toBe('CONTROLLED IN-PROCESS SIMULATION');
    expect(before.status).toBe('Status 500 (flatline)');
    expect(before.latencyText).toBe('Latency: 1.6 ms (in-process)');
    // The suffix follows the attempt's recorded mode for that evidence.
    expect(after.map((e) => e.latencyText)).toEqual([
      'Latency: 0.04 ms',
      'Latency: 0.04 ms (in-process)',
    ]);
    expect(after.map((e) => e.modeLabel)).toEqual([
      'EXTERNAL HTTP REQUEST',
      'CONTROLLED IN-PROCESS SIMULATION',
    ]);
  });

  it('states the Treatment_State of each attempt and picks the newest', () => {
    const fail = verificationView('FAIL');
    const pass = verificationView('PASS');
    expect(treatmentSnapshotText(fail.treatmentSnapshot)).toBe(
      'Treatment active for this attempt: VULNERABLE (version 0, reset epoch 0)',
    );
    expect(latestVerification([pass, fail])?.id).toBe(pass.id);
    expect(latestVerification([])).toBeNull();
  });

  it('announces PASS for the tested payload, FAIL with a count and NOT COVERED', () => {
    expect(verifyAnnouncement(verificationView('PASS'))).toBe(
      'Verify Cure PASS for the tested payload',
    );
    expect(verifyAnnouncement(verificationView('FAIL'))).toBe(
      'Verify Cure FAIL: 1 assertion failed',
    );
    expect(verifyAnnouncement({ result: 'NOT_COVERED', explanation: 'x' })).toBe(
      'Verify Cure: NOT COVERED BY THIS TREATMENT',
    );
  });
});

describe('telemetryReading with Verify Cure attempts', () => {
  const view = completedView();
  const treated = { version: 1, resetEpoch: 0 };

  it('is RECOVERED when the latest attempt after the latest flatline is PASS', () => {
    const attempts = [verificationView('FAIL'), verificationView('PASS')];
    expect(telemetryReading(treated, view, attempts).state).toBe('RECOVERED');
  });

  it('is not RECOVERED when the latest attempt is FAIL or the treatment changed since', () => {
    expect(
      telemetryReading({ version: 0, resetEpoch: 0 }, view, [verificationView('FAIL')]).state,
    ).toBe('FLATLINE');
    // The flatline stays until a Verify Cure PASS under the current treatment (Req 29.2).
    expect(
      telemetryReading({ version: 2, resetEpoch: 0 }, view, [verificationView('PASS')]).state,
    ).toBe('FLATLINE');
  });

  it('is RESET after a reset newer than every result, even after a PASS', () => {
    expect(
      telemetryReading({ version: 2, resetEpoch: 1 }, view, [verificationView('PASS')]),
    ).toMatchObject({ state: 'IDLE', note: 'RESET' });
  });
});
