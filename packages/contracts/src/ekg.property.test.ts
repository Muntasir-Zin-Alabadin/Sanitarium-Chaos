import fc from 'fast-check';
import {
  EKG_RESET_TEXT,
  EKG_TEXT,
  deriveEkgState,
  type EkgExamination,
  type EkgInput,
  type EkgPointKind,
  type EkgResult,
  type EkgVerification,
  type FailureClass,
} from './index';

// The oracle restates design 4.3.4 over one merged, time-ordered table of recorded events
// (Examination results, Verify Cure replays and attempts). It does not call ekg.ts helpers.

const BASE_MS = Date.UTC(2026, 10, 21, 10, 0, 0);
const at = (minute: number): string => new Date(BASE_MS + minute * 60_000).toISOString();

const STATUS_2XX = [200, 201];
const STATUS_4XX = [400, 404, 409, 413, 422];
const STATUS_5XX = [500, 503];
const OTHER_STATUS = [102, 302];
const FAILURE_CLASSES: FailureClass[] = [
  'VALID_REJECTION',
  'UNEXPECTED_CRASH',
  'IMPROPER_VALIDATION',
  'SUSPICIOUS_ACCEPTANCE',
  'POTENTIAL_SECURITY_ISSUE',
];

const statusArb = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...STATUS_2XX) },
  { weight: 4, arbitrary: fc.constantFrom(...STATUS_4XX) },
  { weight: 3, arbitrary: fc.constantFrom(...STATUS_5XX) },
  { weight: 1, arbitrary: fc.constantFrom(...OTHER_STATUS) },
);

/** An epoch or version recorded at or before the current one, biased to the current one. */
const upTo = (current: number): fc.Arbitrary<number> =>
  fc.oneof(fc.constant(current), fc.nat({ max: current }));

/**
 * Input families, so every row of design 4.3.4 is reached in 100 runs:
 * - generic: any mix of results, findings and attempts
 * - empty: nothing recorded yet
 * - afterReset: everything recorded before the current reset epoch
 * - calm: no crash, only valid rejections, no attempts
 * - anomalous: no crash, any failure class, no attempts (keeps ADVERSE reachable now that
 *   a newer treatment no longer clears a flatline)
 */
type Shape = 'generic' | 'empty' | 'afterReset' | 'calm' | 'anomalous';

/** A recorded result: only a 5xx can be a flatline (the Demo_Lab crash is a 500). */
const resultArb = (minute: number, maxVersion: number, calm: boolean): fc.Arbitrary<EkgResult> =>
  fc
    .record({
      status: statusArb,
      crash: calm ? fc.constant(false) : fc.boolean(),
      treatmentVersion: upTo(maxVersion),
    })
    .map(({ status, crash, treatmentVersion }) => ({
      status,
      flatline: status >= 500 && crash,
      createdAt: at(minute),
      meta: { treatmentVersion },
    }));

/** An epoch for recorded data: below the current one after a reset, else at or below it. */
const recordedEpoch = (current: number, shape: Shape): fc.Arbitrary<number> =>
  shape === 'afterReset' ? fc.nat({ max: current - 1 }) : upTo(current);

/** Examination results at non-decreasing minutes from `start`. */
const examinationArb = (
  version: number,
  resetEpoch: number,
  shape: Shape,
): fc.Arbitrary<EkgExamination> => {
  const calm = shape === 'calm';
  const noCrash = calm || shape === 'anomalous';
  return fc
    .record({
      start: fc.nat({ max: 60 }),
      steps: fc.array(fc.nat({ max: 2 }), { maxLength: 10 }),
      withBaseline: fc.boolean(),
      resetEpoch: recordedEpoch(resetEpoch, shape),
      classes: fc.array(
        calm ? fc.constant<FailureClass>('VALID_REJECTION') : fc.constantFrom(...FAILURE_CLASSES),
        { maxLength: 10 },
      ),
    })
    .chain(({ start, steps, withBaseline, resetEpoch: epoch, classes }) => {
      const minutes: number[] = [];
      let minute = start;
      for (const step of steps) {
        minute += step;
        minutes.push(minute);
      }
      return fc.record({
        resetEpoch: fc.constant(epoch),
        baseline: withBaseline ? resultArb(start, version, noCrash) : fc.constant(undefined),
        results: fc.tuple(...minutes.map((m) => resultArb(m, version, noCrash))),
        findings: fc.constant(classes.map((failureClass) => ({ failureClass }))),
      });
    });
};

/** Verify Cure attempts at distinct minutes (ties would make "latest" depend on input order). */
const attemptsArb = (
  version: number,
  resetEpoch: number,
  shape: Shape,
): fc.Arbitrary<EkgVerification[]> =>
  fc.uniqueArray(fc.nat({ max: 90 }), { maxLength: 4 }).chain((minutes) =>
    fc.tuple(
      ...minutes.map((minute) =>
        fc
          .record({
            pass: fc.boolean(),
            crash: fc.boolean(),
            // Often the current epochs (an attempt under the active treatment), sometimes older.
            snapshotVersion: upTo(version),
            snapshotEpoch: recordedEpoch(resetEpoch, shape),
            replayStatus: fc.constantFrom(...STATUS_4XX),
          })
          .map(({ pass, crash, snapshotVersion, snapshotEpoch, replayStatus }) => {
            const flatline = !pass && crash;
            const recorded = (status: number, isFlatline: boolean): EkgResult => ({
              status,
              flatline: isFlatline,
              createdAt: at(minute),
              meta: { treatmentVersion: snapshotVersion },
            });
            return {
              result: pass ? ('PASS' as const) : ('FAIL' as const),
              createdAt: at(minute),
              treatmentSnapshot: { version: snapshotVersion, resetEpoch: snapshotEpoch },
              after: {
                replay: recorded(flatline ? 500 : replayStatus, flatline),
                baseline: recorded(200, false),
              },
            };
          }),
      ),
    ),
  );

// Weights give every state and the reset variant a share of the inputs; the coverage check
// after the run fails if any of them is missed in the 100 runs.
const inputArb: fc.Arbitrary<EkgInput> = fc
  .oneof(
    { weight: 4, arbitrary: fc.constant<Shape>('generic') },
    { weight: 1, arbitrary: fc.constant<Shape>('empty') },
    { weight: 1, arbitrary: fc.constant<Shape>('afterReset') },
    { weight: 1, arbitrary: fc.constant<Shape>('calm') },
    { weight: 1, arbitrary: fc.constant<Shape>('anomalous') },
  )
  .chain((shape) =>
    fc
      .record({
        version: fc.nat({ max: 3 }),
        resetEpoch: shape === 'afterReset' ? fc.integer({ min: 1, max: 2 }) : fc.nat({ max: 2 }),
      })
      .chain((treatment) => {
        if (shape === 'empty') {
          return fc.record({
            treatment: fc.constant(treatment),
            examination: fc.constantFrom<EkgExamination | null>(null, {
              resetEpoch: treatment.resetEpoch,
              results: [],
              findings: [],
            }),
            verifications: fc.constant([]),
          });
        }
        return fc.record({
          treatment: fc.constant(treatment),
          examination: fc.option(examinationArb(treatment.version, treatment.resetEpoch, shape), {
            nil: null,
            freq: 6,
          }),
          verifications:
            shape === 'calm' || shape === 'anomalous'
              ? fc.constant([])
              : attemptsArb(treatment.version, treatment.resetEpoch, shape),
        });
      }),
  );

/** `epoch` is the reset epoch the row was recorded in (its Examination's or its attempt's). */
type Row =
  | { kind: 'RESULT'; t: number; status: number; flatline: boolean; epoch: number }
  | { kind: 'ATTEMPT'; t: number; pass: boolean; version: number; epoch: number };

function kindOf(status: number): EkgPointKind {
  const hundreds = Math.floor(status / 100);
  if (hundreds === 2) return 'PULSE';
  if (hundreds === 4) return 'NOTCH';
  if (hundreds === 5) return 'FLAT';
  return 'NEUTRAL';
}

/** Reference: design 4.3.4 evaluated over the ordered table. */
function oracle(input: EkgInput): { state: string; text: string; waveform: EkgPointKind[] } {
  const { treatment, examination } = input;
  const attempts = input.verifications ?? [];
  const examRows: Row[] = [];
  if (examination !== null) {
    const all =
      examination.baseline === undefined
        ? examination.results
        : [examination.baseline, ...examination.results];
    for (const r of all) {
      examRows.push({
        kind: 'RESULT',
        t: Date.parse(r.createdAt),
        status: r.status,
        flatline: r.flatline,
        epoch: examination.resetEpoch,
      });
    }
  }
  const sortedAttempts = [...attempts].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
  const table: Row[] = [...examRows];
  for (const a of sortedAttempts) {
    const t = Date.parse(a.createdAt);
    table.push(
      {
        kind: 'RESULT',
        t,
        status: a.after.replay.status,
        flatline: a.after.replay.flatline,
        epoch: a.treatmentSnapshot.resetEpoch,
      },
      {
        kind: 'RESULT',
        t,
        status: a.after.baseline.status,
        flatline: false,
        epoch: a.treatmentSnapshot.resetEpoch,
      },
      {
        kind: 'ATTEMPT',
        t,
        pass: a.result === 'PASS',
        version: a.treatmentSnapshot.version,
        epoch: a.treatmentSnapshot.resetEpoch,
      },
    );
  }
  const results = table.filter((r) => r.kind === 'RESULT');
  const attemptRows = table.filter((r) => r.kind === 'ATTEMPT');

  if (results.length === 0) return { state: 'IDLE', text: EKG_TEXT.IDLE, waveform: [] };
  const examOld = examination === null || examination.resetEpoch < treatment.resetEpoch;
  if (examOld && attemptRows.every((a) => a.epoch < treatment.resetEpoch)) {
    return { state: 'IDLE', text: EKG_RESET_TEXT, waveform: [] };
  }
  const waveform = results.map((r) => kindOf(r.status));
  const latest = attemptRows.at(-1);
  const flatlines = results.filter((r) => r.flatline);
  if (
    latest !== undefined &&
    latest.pass &&
    latest.version === treatment.version &&
    latest.epoch === treatment.resetEpoch &&
    flatlines.every((r) => r.t < latest.t)
  ) {
    return { state: 'RECOVERED', text: EKG_TEXT.RECOVERED, waveform };
  }
  // Req 29.2 (user decision 2026-11-21): a flatline stays until a newer PASS (above) or a
  // reset; a newer treatment alone does not clear it.
  if (flatlines.some((r) => r.epoch >= treatment.resetEpoch)) {
    return { state: 'FLATLINE', text: EKG_TEXT.FLATLINE, waveform };
  }
  if (examination?.findings.some((f) => f.failureClass !== 'VALID_REJECTION')) {
    return { state: 'ADVERSE', text: EKG_TEXT.ADVERSE, waveform };
  }
  return { state: 'STABLE', text: EKG_TEXT.STABLE, waveform };
}

/** The same recorded data with unrelated keys added and the attempts in another order. */
function withNoise(input: EkgInput, order: readonly number[]): EkgInput {
  const attempts = input.verifications ?? [];
  const shuffled = order.map((i) => attempts[i]!).map((a) => ({ ...a, renderedAt: 'later' }));
  const examination =
    input.examination === null ? null : { ...input.examination, uiExpanded: true, poll: 3 };
  return {
    ...input,
    treatment: { ...input.treatment, treatmentTitle: 'unrelated' },
    examination,
    verifications: shuffled,
  } as EkgInput;
}

const seen = new Set<string>();

beforeAll(() => {
  jest.useFakeTimers();
});

afterAll(() => {
  jest.useRealTimers();
});

// Feature: sanitarium-chaos, Property 33: EKG state and whispers derive only from recorded data
// **Validates: Requirements 29.1, 29.2, 29.3, 29.4, 29.5**
// The whisper clause (every whisper references an existing finding or is tagged decorative)
// is added to this test in task 5.9, when whispers exist.
describe('Property 33: EKG state and whispers derive only from recorded data', () => {
  it('is deterministic, ignores non-recorded fields and the clock, and matches the ordered-table oracle', () => {
    fc.assert(
      fc.property(
        inputArb.chain((input) =>
          fc.tuple(
            fc.constant(input),
            fc.shuffledSubarray([...(input.verifications ?? []).keys()], {
              minLength: (input.verifications ?? []).length,
            }),
            fc.integer({ min: 0, max: 4_000_000_000_000 }),
          ),
        ),
        ([input, order, laterClock]) => {
          jest.setSystemTime(BASE_MS);
          const reading = deriveEkgState(input);
          // Deterministic, and the wall clock is not an input.
          jest.setSystemTime(laterClock);
          expect(deriveEkgState(input)).toEqual(reading);
          // Unrelated keys and the input order of attempts change nothing.
          expect(deriveEkgState(withNoise(input, order))).toEqual(reading);

          const expected = oracle(input);
          expect(reading.state).toBe(expected.state);
          expect(reading.text).toBe(expected.text);
          expect(reading.note).toBe(expected.text === EKG_RESET_TEXT ? 'RESET' : null);
          expect(reading.waveform.map((p) => p.kind)).toEqual(expected.waveform);
          // Req 29.4: no waveform activity while IDLE.
          if (reading.state === 'IDLE') expect(reading.waveform).toEqual([]);
          seen.add(reading.note ?? reading.state);
        },
      ),
      { numRuns: 100 },
    );
    // The generators reach every state and the reset variant.
    expect([...seen].sort()).toEqual(
      ['ADVERSE', 'FLATLINE', 'IDLE', 'RECOVERED', 'RESET', 'STABLE'].sort(),
    );
  });
});
