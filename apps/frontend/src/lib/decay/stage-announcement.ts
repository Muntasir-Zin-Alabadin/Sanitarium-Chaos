import {
  deriveDecayStage,
  worstDecayStage,
  type DecayStage,
  type EkgReading,
} from '@sanitarium/contracts';
import { patientShortName } from '@/lib/ekg/waveform';

/**
 * Ward stage from the Patient readings (Req 27.10): `worstDecayStage` of the loaded ones.
 * `settled` is false while any reading is not loaded (null).
 */
export function wardDecayStage(readings: readonly (Pick<EkgReading, 'state'> | null)[]): {
  stage: DecayStage;
  settled: boolean;
} {
  const stages: DecayStage[] = [];
  for (const reading of readings) if (reading !== null) stages.push(deriveDecayStage(reading));
  return { stage: worstDecayStage(stages), settled: stages.length === readings.length };
}

// Announcement of a Decay_Stage change of the view on screen (design 4.3.8.1, Req 27.11,
// 28.10). Pure: the scope component keeps the last tracked value and pushes the returned
// text once to the single live region. The first settled stage of a view is its baseline
// and is not announced, so opening a view or loading its telemetry says nothing.

export interface StageTrack {
  /** The view: 'ward' or the open Patient's id. */
  readonly key: string;
  readonly stage: DecayStage;
}

/** "Ledger room condition: dark" or "Ward condition: dark". */
export function stageAnnouncementText(stage: DecayStage, patientLabel: string | null): string {
  const condition = `condition: ${stage.toLowerCase()}`;
  return patientLabel === null
    ? `Ward ${condition}`
    : `${patientShortName(patientLabel)} room ${condition}`;
}

/**
 * Next tracked value and the announcement for it: text only when the same view moves to
 * another stage; null when the stage is unchanged (for example a no-op reset) or when the
 * view is new.
 */
export function trackStage(
  previous: StageTrack | null,
  next: StageTrack,
  patientLabel: string | null,
): { track: StageTrack; announcement: string | null } {
  const changed = previous !== null && previous.key === next.key && previous.stage !== next.stage;
  return {
    track: next,
    announcement: changed ? stageAnnouncementText(next.stage, patientLabel) : null,
  };
}
