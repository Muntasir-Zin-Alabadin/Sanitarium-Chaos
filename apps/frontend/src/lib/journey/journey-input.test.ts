import type { PatientView } from '@sanitarium/contracts';
import { PRIMARY, autopsyView, verificationView } from '@/lib/care/__fixtures__/care';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { buildJourneyInput, journeyForRoom, latestTerminalView } from './journey-input';

const vulnerable: PatientView['treatment'] = {
  state: 'VULNERABLE',
  version: 0,
  resetEpoch: 0,
  treatmentTitle: 'Guard the ledger transfer',
  resolves: 'Unhandled negative amount',
};
const treated: PatientView['treatment'] = { ...vulnerable, state: 'TREATED', version: 1 };
const ledger = { seedKey: 'LEDGER_TRANSFER' as const, treatment: vulnerable };

describe('buildJourneyInput and journeyForRoom', () => {
  it('step 1 with no terminal Examination', () => {
    const journey = journeyForRoom({
      patient: ledger,
      terminalView: null,
      careByFinding: {},
      running: false,
    });
    expect(journey.text).toBe('Step 1 of 7: Admit');
    expect(journey.action).toBe('START_EXAMINATION');
  });

  it('step 3 reads "Crash found" for Ledger and "Finding recorded" for Profile/Update', () => {
    const base = { terminalView: completedView(), careByFinding: {}, running: false };
    expect(journeyForRoom({ ...base, patient: ledger }).text).toBe('Step 3 of 7: Crash found');
    expect(
      journeyForRoom({ ...base, patient: { ...ledger, seedKey: 'PROFILE_UPDATE' } }).text,
    ).toBe('Step 3 of 7: Finding recorded');
  });

  it('reads the primary Autopsy, treatment and Verify Cure attempts from the care slice', () => {
    const terminalView = completedView();
    const autopsy = autopsyView();
    const withAutopsy = { [PRIMARY.id]: { autopsy, verifications: [] } };
    expect(
      journeyForRoom({ patient: ledger, terminalView, careByFinding: withAutopsy, running: false })
        .step,
    ).toBe(4);
    const treatedPatient = { ...ledger, treatment: treated };
    expect(
      journeyForRoom({
        patient: treatedPatient,
        terminalView,
        careByFinding: withAutopsy,
        running: false,
      }).step,
    ).toBe(5);
    const passed = { [PRIMARY.id]: { autopsy, verifications: [verificationView('PASS')] } };
    const input = buildJourneyInput({
      patient: treatedPatient,
      terminalView,
      careByFinding: passed,
      running: false,
    });
    expect(input.ekg.state).toBe('RECOVERED');
    expect(input.verifications).toHaveLength(1);
    expect(
      journeyForRoom({
        patient: treatedPatient,
        terminalView,
        careByFinding: passed,
        running: true,
      }),
    ).toMatchObject({ step: 7, action: 'RESET_PATIENT', actionDisabled: true });
  });

  it('keeps the previous terminal view while a new Examination is RUNNING', () => {
    const terminal = completedView();
    const running = { ...completedView(), status: 'RUNNING' as const };
    expect(latestTerminalView(running, terminal)).toBe(terminal);
    expect(latestTerminalView(terminal, null)).toBe(terminal);
    expect(latestTerminalView(null, null)).toBeNull();
  });
});
