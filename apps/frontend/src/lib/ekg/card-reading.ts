import type {
  EkgReading,
  ExaminationView,
  PatientView,
  VerificationView,
} from '@sanitarium/contracts';
import { primaryFinding } from '@/lib/care/view-model';
import { telemetryReading } from '@/lib/examination/view-model';

/** The care data of one finding that the EKG reads (a FindingCareEntry fits). */
export interface EkgFindingCare {
  readonly loaded: boolean;
  readonly verifications: readonly VerificationView[];
}

/**
 * EKG reading for a Patient card from what this page has recorded. Null ("not loaded") when
 * the Patient has a recorded Examination that is not loaded yet, or its primary finding's
 * Verify Cure history is not loaded yet: showing IDLE or FLATLINE then would state
 * something the recorded data may not say (Req 29.1, 29.4).
 */
export function cardEkgReading(
  patient: Pick<PatientView, 'treatment' | 'latestExaminationId'>,
  view: ExaminationView | null,
  careByFinding: Readonly<Record<string, EkgFindingCare | undefined>>,
): EkgReading | null {
  if (view === null && patient.latestExaminationId !== undefined) return null;
  const primary = primaryFinding(view);
  if (primary !== null && careByFinding[primary.id]?.loaded !== true) return null;
  const verifications: VerificationView[] = [];
  for (const finding of view?.findings ?? []) {
    verifications.push(...(careByFinding[finding.id]?.verifications ?? []));
  }
  return telemetryReading(patient.treatment, view, verifications);
}
