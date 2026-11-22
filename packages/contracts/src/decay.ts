import type { EkgReading, EkgState } from './ekg';

// Decay_Stage of a Room and of the Admissions ward (design 4.3.4.1, Req 27.8 to 27.11, 27.34).
// Pure: no clock, no randomness, no I/O, no decorative state. The stage reads only the
// EKG_State, so it inherits the recorded-data-only guarantee of deriveEkgState.

/** In order of increasing decay. */
export const DECAY_STAGES = ['STERILE', 'STAINED', 'DIMMING', 'DARK'] as const;
export type DecayStage = (typeof DECAY_STAGES)[number];

const STAGE_BY_EKG_STATE: Readonly<Record<EkgState, DecayStage>> = {
  IDLE: 'STERILE',
  STABLE: 'STERILE',
  RECOVERED: 'STAINED',
  ADVERSE: 'DIMMING',
  FLATLINE: 'DARK',
};

/** Req 27.8. The reading comes from deriveEkgState over the latest terminal Examination (27.34). */
export function deriveDecayStage(reading: Pick<EkgReading, 'state'>): DecayStage {
  return STAGE_BY_EKG_STATE[reading.state];
}

/** Req 27.10. Most decayed stage in DECAY_STAGES order; [] gives 'STERILE'. Input order is irrelevant. */
export function worstDecayStage(stages: readonly DecayStage[]): DecayStage {
  let worst = 0;
  for (const stage of stages) worst = Math.max(worst, DECAY_STAGES.indexOf(stage));
  return DECAY_STAGES[worst]!;
}

/** Visible Room text per stage (Req 27.11). */
export const DECAY_STAGE_TEXT: Readonly<Record<DecayStage, string>> = {
  STERILE: 'ROOM CONDITION: STERILE',
  STAINED: 'ROOM CONDITION: STAINED',
  DIMMING: 'ROOM CONDITION: DIMMING',
  DARK: 'ROOM CONDITION: DARK',
};

/** Visible Admissions ward text for the worst Patient stage (Req 27.10, 27.11). */
export const WARD_DECAY_STAGE_TEXT: Readonly<Record<DecayStage, string>> = {
  STERILE: 'WARD CONDITION: STERILE',
  STAINED: 'WARD CONDITION: STAINED',
  DIMMING: 'WARD CONDITION: DIMMING',
  DARK: 'WARD CONDITION: DARK',
};

/** Shown with the STAINED Room text (Req 27.15). */
export const STAINED_HISTORY_NOTE = 'RECORDED HISTORY IS PRESERVED';
