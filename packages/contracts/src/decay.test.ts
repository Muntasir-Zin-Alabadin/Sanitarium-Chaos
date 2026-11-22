import {
  DECAY_STAGES,
  DECAY_STAGE_TEXT,
  STAINED_HISTORY_NOTE,
  WARD_DECAY_STAGE_TEXT,
  deriveDecayStage,
  deriveEkgState,
  worstDecayStage,
  type DecayStage,
} from './index';

const at = (minute: number): string => new Date(Date.UTC(2026, 10, 22, 10, minute)).toISOString();
const result = (status: number, minute: number) => ({
  id: `result-${status}-${minute}`,
  status,
  flatline: false,
  createdAt: at(minute),
  meta: { treatmentVersion: 0 },
});

describe('deriveDecayStage', () => {
  it.each([
    ['IDLE', 'STERILE'],
    ['STABLE', 'STERILE'],
    ['RECOVERED', 'STAINED'],
    ['ADVERSE', 'DIMMING'],
    ['FLATLINE', 'DARK'],
  ] as const)('maps %s to %s (design 4.3.4.1)', (state, stage) => {
    expect(deriveDecayStage({ state })).toBe(stage);
  });

  it('gives STERILE for both IDLE variants', () => {
    const empty = deriveEkgState({ treatment: { version: 0, resetEpoch: 0 }, examination: null });
    expect(empty).toMatchObject({ state: 'IDLE', note: null });
    expect(deriveDecayStage(empty)).toBe('STERILE');

    const reset = deriveEkgState({
      treatment: { version: 0, resetEpoch: 1 },
      examination: { resetEpoch: 0, results: [result(500, 1)], findings: [] },
    });
    expect(reset).toMatchObject({ state: 'IDLE', note: 'RESET' });
    expect(deriveDecayStage(reset)).toBe('STERILE');
  });
});

describe('stage texts', () => {
  it('names the stage for the Room and the ward', () => {
    for (const stage of DECAY_STAGES) {
      expect(DECAY_STAGE_TEXT[stage]).toBe(`ROOM CONDITION: ${stage}`);
      expect(WARD_DECAY_STAGE_TEXT[stage]).toBe(`WARD CONDITION: ${stage}`);
    }
    expect(STAINED_HISTORY_NOTE).toBe('RECORDED HISTORY IS PRESERVED');
  });
});

describe('worstDecayStage', () => {
  it('gives STERILE for no stages', () => {
    expect(worstDecayStage([])).toBe('STERILE');
  });

  it.each<[DecayStage[], DecayStage]>([
    [['STERILE', 'STAINED', 'STERILE'], 'STAINED'],
    [['DIMMING', 'STAINED', 'STERILE'], 'DIMMING'],
    [['STERILE', 'DARK', 'DIMMING'], 'DARK'],
    [['STERILE', 'STERILE', 'STERILE'], 'STERILE'],
  ])('picks the most decayed of %j in any order', (stages, worst) => {
    expect(worstDecayStage(stages)).toBe(worst);
    expect(worstDecayStage([...stages].reverse())).toBe(worst);
    expect(worstDecayStage([stages[1]!, stages[2]!, stages[0]!])).toBe(worst);
  });
});
