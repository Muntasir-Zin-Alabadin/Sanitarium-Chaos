import { PRIMARY, verificationView } from '@/lib/care/__fixtures__/care';
import { cardEkgReading } from '@/lib/ekg/card-reading';
import { gridLines, patientShortName } from '@/lib/ekg/waveform';
import { completedView } from '@/lib/examination/__fixtures__/examination';

// Pure inputs of the bedside EKG (moved from the removed 5.4 sweep monitor tests, task 5.33).

const treated = { version: 1, resetEpoch: 0 };

describe('patientShortName and cardEkgReading', () => {
  it('uses the first part of the label', () => {
    expect(patientShortName('Ledger / Transfer')).toBe('Ledger');
    expect(patientShortName('Single')).toBe('Single');
  });

  it('is not loaded while a recorded Examination or its Verify Cure history is missing', () => {
    const patient = {
      treatment: { ...treated, state: 'TREATED' as const, treatmentTitle: 't', resolves: 'r' },
    };
    expect(cardEkgReading({ ...patient, latestExaminationId: 'x' }, null, {})).toBeNull();
    expect(cardEkgReading(patient, completedView(), {})).toBeNull();
    expect(cardEkgReading(patient, null, {})?.state).toBe('IDLE');
    const care = { [PRIMARY.id]: { loaded: true, verifications: [verificationView('PASS')] } };
    expect(cardEkgReading(patient, completedView(), care)?.state).toBe('RECOVERED');
  });
});

describe('gridLines', () => {
  it('places lines every cell inside the box', () => {
    expect(gridLines(50, 30, 20)).toEqual({ x: [20, 40], y: [20] });
  });
});
