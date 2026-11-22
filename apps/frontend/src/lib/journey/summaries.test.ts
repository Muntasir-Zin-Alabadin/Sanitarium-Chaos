import type {
  EkgState,
  ExaminationView,
  FailureClass,
  JourneyStep,
  TreatmentView,
  VerificationView,
} from '@sanitarium/contracts';
import { OTHER, verificationView } from '@/lib/care/__fixtures__/care';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { PRIMARY_KEY_LABEL, journeySummary } from './summaries';

const treatment: TreatmentView = {
  state: 'TREATED',
  version: 1,
  resetEpoch: 0,
  treatmentTitle: 'Guard the ledger transfer',
  resolves: 'Unhandled negative amount',
};

function summary(
  step: JourneyStep,
  terminalView: ExaminationView | null,
  ekgState: EkgState = 'STABLE',
  verifications: readonly VerificationView[] = [],
): string {
  return journeySummary({ journey: { step }, terminalView, ekgState, treatment, verifications });
}

const base = completedView();
const withPrimaryClass = (failureClass: FailureClass) =>
  completedView({
    findings: [{ ...base.findings[0]!, failureClass }, base.findings[1]!],
  });
/** No primary finding: only the valid rejection (and optionally other anomalies). */
const noPrimary = (others = 0) =>
  completedView({
    results: [base.results[1]!],
    findings: [
      base.findings[1]!,
      ...Array.from({ length: others }, () => ({ ...OTHER, isPrimary: false })),
    ],
  });

const rows: [string, string][] = [
  [
    summary(1, null),
    'No examination is recorded for this Patient since admission or the last reset.',
  ],
  [
    summary(2, completedView({ status: 'BASELINE_FAILED' })),
    'The baseline request did not match the expected response, so the examination paused before any adversarial test.',
  ],
  [
    summary(2, completedView({ status: 'INTERRUPTED', findings: [] })),
    'The last examination was interrupted with 2 tests completed and 1 not executed, and the tested payloads did not reproduce the primary weakness.',
  ],
  [
    summary(
      2,
      completedView({
        status: 'ABORTED_TIMEOUT',
        executedCount: 1,
        notExecutedCount: 2,
        findings: [],
      }),
    ),
    'The last examination reached its time limit with 1 test completed and 2 not executed, and the tested payloads did not reproduce the primary weakness.',
  ],
  [
    summary(2, noPrimary(1), 'ADVERSE'),
    'The last examination recorded 1 anomaly, and the tested payloads did not reproduce the primary weakness.',
  ],
  [
    summary(2, noPrimary(2), 'ADVERSE'),
    'The last examination recorded 2 anomalies, and the tested payloads did not reproduce the primary weakness.',
  ],
  [
    summary(2, noPrimary(0), 'STABLE'),
    'The last examination recorded no anomalies, and the tested payloads did not reproduce the primary weakness.',
  ],
  [
    summary(2, noPrimary(1), 'FLATLINE'),
    'Unhandled server error observed in the last examination, outside the primary weakness.',
  ],
  [
    summary(3, withPrimaryClass('UNEXPECTED_CRASH')),
    'Unhandled server error observed: test "Negative amount" returned status 500.',
  ],
  [
    summary(3, withPrimaryClass('POTENTIAL_SECURITY_ISSUE')),
    'Potential security issue recorded: test "Negative amount" returned status 500.',
  ],
  [
    summary(3, withPrimaryClass('IMPROPER_VALIDATION')),
    'Improper validation recorded: test "Negative amount" returned status 500.',
  ],
  [
    summary(3, withPrimaryClass('SUSPICIOUS_ACCEPTANCE')),
    'Suspicious acceptance recorded: test "Negative amount" returned status 500.',
  ],
  [
    summary(4, base),
    'The autopsy report for test "Negative amount" is ready and recommends the simulated patch "Guard the ledger transfer".',
  ],
  [
    summary(5, base),
    'The simulated patch "Guard the ledger transfer" is applied and resolves only this weakness: Unhandled negative amount.',
  ],
  [
    summary(6, base, 'FLATLINE', [
      {
        ...verificationView('FAIL'),
        treatmentSnapshot: { state: 'TREATED', version: 1, resetEpoch: 0 },
      },
    ]),
    'The latest Verify Cure attempt failed 1 of 2 assertions for the tested payload.',
  ],
  [
    summary(6, base, 'FLATLINE', [verificationView('PASS')]),
    'The latest Verify Cure attempt passed, but newer telemetry is recorded, so verify the tested payload again.',
  ],
  [
    summary(7, base, 'RECOVERED', [verificationView('PASS')]),
    'Verify Cure passed for the tested payload; findings not covered by this treatment stay as recorded.',
  ],
];

describe('journeySummary', () => {
  it.each(rows)('renders %s', (actual, expected) => {
    expect(actual).toBe(expected);
  });

  it('follows the copy rules in every template and key label', () => {
    const texts = [...rows.map(([actual]) => actual), ...Object.values(PRIMARY_KEY_LABEL)];
    for (const text of texts) {
      expect(text).not.toMatch(/\breal\b/i);
      expect(text).not.toMatch(/secure/i);
    }
    expect(summary(3, withPrimaryClass('POTENTIAL_SECURITY_ISSUE'))).toMatch(/^Potential /);
    expect(summary(3, withPrimaryClass('UNEXPECTED_CRASH'))).toContain(
      'Unhandled server error observed',
    );
  });
});
