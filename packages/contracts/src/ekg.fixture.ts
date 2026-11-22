import fc from 'fast-check';
import type { EkgExamResult, EkgExamination, EkgInput, EkgResult, EkgVerification } from './ekg';
import type { FailureClass } from './enums';

// Recorded-data generators of the Property 33 test, shared with the Property 42 test.
// Test-only (excluded from the build): never import this from library code.

export const BASE_MS = Date.UTC(2026, 10, 21, 10, 0, 0);
export const at = (minute: number): string => new Date(BASE_MS + minute * 60_000).toISOString();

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
const resultArb = (
  minute: number,
  maxVersion: number,
  calm: boolean,
): fc.Arbitrary<EkgExamResult> =>
  fc
    .record({
      id: fc.uuid(),
      status: statusArb,
      crash: calm ? fc.constant(false) : fc.boolean(),
      treatmentVersion: upTo(maxVersion),
    })
    .map(({ id, status, crash, treatmentVersion }) => ({
      id,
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
      return fc
        .record({
          resetEpoch: fc.constant(epoch),
          baseline: withBaseline ? resultArb(start, version, noCrash) : fc.constant(undefined),
          results: fc.tuple(...minutes.map((m) => resultArb(m, version, noCrash))),
        })
        .map((exam) => ({
          ...exam,
          // Finding i belongs to adversarial result i; extra classes point at no result.
          findings: classes.map((failureClass, i) => ({
            failureClass,
            resultId: exam.results[i]?.id ?? `unmatched-${i}`,
          })),
        }));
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

/**
 * Recorded EKG input of one Patient (the latest terminal Examination, its attempts and the
 * treatment epochs). Weights give every state and the reset variant a share of the inputs.
 */
export const ekgInputArb: fc.Arbitrary<EkgInput> = fc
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

/** Recorded results of a RUNNING Examination (never terminal, so never an EKG input). */
export const runningResultsArb: fc.Arbitrary<EkgExamResult[]> = fc.array(
  fc.nat({ max: 120 }).chain((minute) => resultArb(minute, 3, false)),
  { maxLength: 6 },
);
