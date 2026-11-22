import {
  PRIMARY_UNTREATED_IS_CRASH,
  deriveJourneyStep,
  type AutopsyView,
  type ExaminationView,
  type JourneyInput,
  type JourneyView,
  type PatientView,
  type VerificationView,
} from '@sanitarium/contracts';
import { primaryFinding } from '@/lib/care/view-model';
import { telemetryReading } from '@/lib/examination/view-model';

// Builds the `deriveJourneyStep` input (design 4.3.4.2) from what the store has recorded.
// Pure: no store access, so the Room and tests pass the slices they hold.

/** The care data of one finding the journey reads (a FindingCareEntry fits). */
export interface JourneyFindingCare {
  readonly autopsy: AutopsyView | null;
  readonly verifications: readonly VerificationView[];
}

export interface JourneySources {
  readonly patient: Pick<PatientView, 'seedKey' | 'treatment'>;
  /**
   * The latest terminal Examination this page holds (status other than RUNNING), or null.
   * While a new Examination runs, pass the terminal view held before it started (27.34).
   */
  readonly terminalView: ExaminationView | null;
  readonly careByFinding: Readonly<Record<string, JourneyFindingCare | undefined>>;
  /** A start or continue request is in flight, or the latest observed view is RUNNING. */
  readonly running: boolean;
}

/** The latest view if it is terminal, otherwise the previously held terminal view. */
export function latestTerminalView(
  view: ExaminationView | null,
  previousTerminal: ExaminationView | null,
): ExaminationView | null {
  if (view !== null && view.status !== 'RUNNING') return view;
  return previousTerminal;
}

export function buildJourneyInput(sources: JourneySources): JourneyInput {
  const { patient, terminalView, careByFinding, running } = sources;
  const verifications: VerificationView[] = [];
  for (const finding of terminalView?.findings ?? []) {
    verifications.push(...(careByFinding[finding.id]?.verifications ?? []));
  }
  const primary = primaryFinding(terminalView);
  const primaryAutopsy =
    primary === null ? null : (careByFinding[primary.id]?.autopsy ?? primary.autopsy ?? null);
  const latestTerminal =
    terminalView === null || terminalView.status === 'RUNNING'
      ? null
      : {
          status: terminalView.status,
          resetEpoch: terminalView.resetEpoch,
          findings: terminalView.findings,
        };
  return {
    latestTerminal,
    primaryAutopsyExists: primaryAutopsy !== null,
    verifications,
    treatment: patient.treatment,
    ekg: telemetryReading(patient.treatment, terminalView, verifications),
    primaryIsCrash: PRIMARY_UNTREATED_IS_CRASH[patient.seedKey],
    running,
  };
}

/** Journey step of one Patient's Room from recorded data. */
export function journeyForRoom(sources: JourneySources): JourneyView {
  return deriveJourneyStep(buildJourneyInput(sources));
}
