import fc from 'fast-check';
import { ekgInputArb, runningResultsArb } from './ekg.fixture';
import {
  DECAY_STAGES,
  deriveDecayStage,
  deriveEkgState,
  worstDecayStage,
  type DecayStage,
  type EkgExamination,
  type EkgInput,
  type EkgExamResult,
  type EkgState,
} from './index';

// Mapping restated from design 4.3.4.1; the test does not read decay.ts tables.
const EXPECTED: Readonly<Record<EkgState, DecayStage>> = {
  IDLE: 'STERILE',
  STABLE: 'STERILE',
  RECOVERED: 'STAINED',
  ADVERSE: 'DIMMING',
  FLATLINE: 'DARK',
};
const RANK: Readonly<Record<DecayStage, number>> = { STERILE: 0, STAINED: 1, DIMMING: 2, DARK: 3 };

/** A Patient's Examinations in recorded order, each terminal or RUNNING. */
type Recorded = { status: 'TERMINAL' | 'RUNNING'; exam: EkgExamination };

/** Room stage as the Frontend derives it: the latest terminal Examination only (27.34). */
function roomStage(input: EkgInput, history: readonly Recorded[]): DecayStage {
  const terminal = history.filter((h) => h.status === 'TERMINAL').at(-1)?.exam ?? null;
  return deriveDecayStage(deriveEkgState({ ...input, examination: terminal }));
}

const runningExamArb = (resetEpoch: number): fc.Arbitrary<Recorded> =>
  runningResultsArb.map((results: EkgExamResult[]) => ({
    status: 'RUNNING' as const,
    exam: {
      resetEpoch,
      results,
      findings: [
        { failureClass: 'UNEXPECTED_CRASH' as const, resultId: results[0]?.id ?? 'unmatched' },
      ],
    },
  }));

const stageArb = fc.constantFrom(...DECAY_STAGES);

/** Deep copy of plain recorded data (contracts has no DOM or Node lib for structuredClone). */
const jsonClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// Feature: sanitarium-chaos, Property 42: The Decay_Stage derives only from recorded data and the ward shows the worst Patient stage
// **Validates: Requirements 27.8, 27.9, 27.10, 27.17a, 27.34**
describe('Property 42: The Decay_Stage derives only from recorded data and the ward shows the worst Patient stage', () => {
  it('maps the EKG_State of the latest terminal Examination, ignores RUNNING ones, gives STERILE after a reset and the ward shows the worst stage', () => {
    fc.assert(
      fc.property(
        ekgInputArb.chain((input) =>
          fc.tuple(
            fc.constant(input),
            runningExamArb(input.treatment.resetEpoch),
            fc.tuple(stageArb, stageArb, stageArb),
            fc.nat({ max: 5 }),
          ),
        ),
        ([input, running, stages, rotate]) => {
          const history: Recorded[] =
            input.examination === null ? [] : [{ status: 'TERMINAL', exam: input.examination }];

          // Req 27.8, 27.9: the stage is the 4.3.4.1 mapping of the recorded EKG_State,
          // the same for equal recorded data.
          const reading = deriveEkgState(input);
          const stage = roomStage(input, history);
          expect(stage).toBe(EXPECTED[reading.state]);
          expect(roomStage(jsonClone(input), jsonClone(history))).toBe(stage);

          // Req 27.34: a RUNNING latest Examination does not change the stage.
          expect(roomStage(input, [...history, running])).toBe(stage);

          // Req 27.17a: a reset newer than every result gives STERILE.
          const reset: EkgInput = {
            ...input,
            treatment: { ...input.treatment, resetEpoch: input.treatment.resetEpoch + 1 },
          };
          expect(roomStage(reset, history)).toBe('STERILE');

          // Req 27.10: the ward shows the most decayed of the three stages, in any order.
          const worst = stages.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
          const shift = rotate % 3;
          const rotated = [...stages.slice(shift), ...stages.slice(0, shift)];
          expect(worstDecayStage(stages)).toBe(worst);
          expect(worstDecayStage(rotated)).toBe(worst);
          expect(worstDecayStage([...stages].reverse())).toBe(worst);
        },
      ),
      { numRuns: 100 },
    );
  });
});
