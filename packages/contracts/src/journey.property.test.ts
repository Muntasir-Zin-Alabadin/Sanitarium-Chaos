import fc from 'fast-check';
import {
  EKG_STATES,
  ExaminationStatus,
  FailureClass,
  deriveJourneyStep,
  type JourneyAttempt,
  type JourneyInput,
  type JourneyView,
} from './index';

// The oracle restates the design 4.3.4.2 decision table row by row. It does not call
// journey.ts helpers.

const BASE_MS = Date.UTC(2026, 10, 22, 10, 0, 0);
const at = (minute: number): string => new Date(BASE_MS + minute * 60_000).toISOString();

const TERMINAL = ExaminationStatus.options.filter((s) => s !== 'RUNNING') as Exclude<
  ExaminationStatus,
  'RUNNING'
>[];
const PRIMARY_ID = 'f-primary';
const OTHER_IDS = ['f-1', 'f-2', 'f-3'];

/** A value recorded at or before the current one, biased to the current one. */
const upTo = (current: number): fc.Arbitrary<number> =>
  fc.oneof(fc.constant(current), fc.nat({ max: current }));

/**
 * Families, so every row (including the residual row) is reached in 100 runs:
 * - generic: any mix of recorded data
 * - late: treated, a current Examination with a primary, an Autopsy and attempts on the
 *   primary under the current treatment (rows 5 to 7 and R)
 * - early: untreated, a current Examination with a primary, any attempts (rows 3 and 4)
 */
type Shape = 'generic' | 'late' | 'early';

const attemptsArb = (
  treatment: JourneyInput['treatment'],
  shape: Shape,
): fc.Arbitrary<JourneyAttempt[]> =>
  // Distinct minutes: ties would make "latest" depend on input order.
  fc.uniqueArray(fc.nat({ max: 90 }), { maxLength: 4 }).chain((minutes) =>
    fc.tuple(
      ...minutes.map((minute) =>
        fc.record({
          findingId:
            shape === 'late'
              ? fc.constant(PRIMARY_ID)
              : fc.constantFrom(PRIMARY_ID, PRIMARY_ID, ...OTHER_IDS),
          result: fc.constantFrom('PASS' as const, 'FAIL' as const),
          createdAt: fc.constant(at(minute)),
          treatmentSnapshot: fc.record({
            state:
              shape === 'late'
                ? fc.constant('TREATED' as const)
                : fc.constantFrom('TREATED' as const, 'VULNERABLE' as const),
            // Often the current epochs (an attempt under the active treatment), sometimes stale.
            version: shape === 'late' ? fc.constant(treatment.version) : upTo(treatment.version),
            resetEpoch:
              shape === 'late' ? fc.constant(treatment.resetEpoch) : upTo(treatment.resetEpoch),
          }),
        }),
      ),
    ),
  );

const findingsArb = (shape: Shape): fc.Arbitrary<JourneyTerminalFindings> =>
  fc
    .record({
      others: fc.subarray(OTHER_IDS),
      otherClasses: fc.array(fc.constantFrom(...FailureClass.options), {
        minLength: 3,
        maxLength: 3,
      }),
      primaryClass:
        shape !== 'generic'
          ? fc.constantFrom(...FailureClass.options.filter((c) => c !== 'VALID_REJECTION'))
          : fc.option(fc.constantFrom(...FailureClass.options), { nil: undefined, freq: 4 }),
    })
    .map(({ others, otherClasses, primaryClass }) => [
      ...others.map((id, i) => ({ id, isPrimary: false, failureClass: otherClasses[i]! })),
      ...(primaryClass === undefined
        ? []
        : [{ id: PRIMARY_ID, isPrimary: true, failureClass: primaryClass }]),
    ]);

type JourneyTerminalFindings = NonNullable<JourneyInput['latestTerminal']>['findings'];

const inputArb: fc.Arbitrary<JourneyInput> = fc
  .oneof(
    { weight: 2, arbitrary: fc.constant<Shape>('generic') },
    { weight: 1, arbitrary: fc.constant<Shape>('late') },
    { weight: 1, arbitrary: fc.constant<Shape>('early') },
  )
  .chain((shape) =>
    fc
      .record({
        state:
          shape === 'generic'
            ? fc.constantFrom('TREATED' as const, 'VULNERABLE' as const)
            : fc.constant(shape === 'late' ? ('TREATED' as const) : ('VULNERABLE' as const)),
        version: fc.nat({ max: 3 }),
        resetEpoch: fc.nat({ max: 2 }),
      })
      .chain((treatment) =>
        fc.record({
          latestTerminal:
            shape !== 'generic'
              ? fc.record({
                  status: fc.constantFrom(...TERMINAL),
                  resetEpoch: fc.constant(treatment.resetEpoch),
                  findings: findingsArb(shape),
                })
              : fc.option(
                  fc.record({
                    status: fc.constantFrom(...TERMINAL),
                    resetEpoch: upTo(treatment.resetEpoch),
                    findings: findingsArb(shape),
                  }),
                  { nil: null, freq: 6 },
                ),
          primaryAutopsyExists: shape === 'late' ? fc.constant(true) : fc.boolean(),
          verifications: attemptsArb(treatment, shape),
          treatment: fc.constant(treatment),
          ekg: fc.record({
            state: fc.oneof(
              {
                weight: 5,
                arbitrary: fc.constantFrom(...EKG_STATES.filter((s) => s !== 'RECOVERED')),
              },
              { weight: 1, arbitrary: fc.constant('RECOVERED' as const) },
            ),
          }),
          primaryIsCrash: fc.boolean(),
          running: fc.boolean(),
        }),
      ),
  );

type RowId = 7 | 6 | 5 | 4 | 3 | 2 | 1;

/** Reference: the row conditions of design 4.3.4.2, each evaluated on its own. */
function rowConditions(input: JourneyInput): Record<RowId, boolean> {
  const t = input.latestTerminal;
  const current = t !== null && t.resetEpoch === input.treatment.resetEpoch;
  const primary =
    current && t !== null
      ? t.findings.find((f) => f.isPrimary && f.failureClass !== 'VALID_REJECTION')
      : undefined;
  const since =
    primary === undefined
      ? []
      : input.verifications
          .filter(
            (a) =>
              a.findingId === primary.id &&
              a.treatmentSnapshot.state === 'TREATED' &&
              a.treatmentSnapshot.version === input.treatment.version &&
              a.treatmentSnapshot.resetEpoch === input.treatment.resetEpoch,
          )
          .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const latest = since.at(-1);
  const has = primary !== undefined;
  return {
    7: input.ekg.state === 'RECOVERED',
    6: has && latest?.result === 'FAIL',
    5: input.treatment.state === 'TREATED' && has && since.length === 0,
    4: has && input.primaryAutopsyExists && input.treatment.state === 'VULNERABLE',
    3: has && !input.primaryAutopsyExists,
    2: current && !has,
    1: !current,
  };
}

const ROW_ORDER: RowId[] = [7, 6, 5, 4, 3, 2, 1];
const ROW_VIEW: Record<RowId | 'R', { step: number; label: string; action: string }> = {
  7: { step: 7, label: 'Recovered', action: 'RESET_PATIENT' },
  6: { step: 6, label: 'Verify', action: 'VERIFY_CURE' },
  5: { step: 5, label: 'Treat', action: 'VERIFY_CURE' },
  4: { step: 4, label: 'Autopsy', action: 'APPLY_TREATMENT' },
  3: { step: 3, label: '', action: 'AUTOPSY' },
  2: { step: 2, label: 'Examine', action: '' },
  1: { step: 1, label: 'Admit', action: 'START_EXAMINATION' },
  R: { step: 6, label: 'Verify', action: 'VERIFY_CURE' },
};

function oracle(input: JourneyInput): { row: RowId | 'R'; view: Omit<JourneyView, 'text'> } {
  const conditions = rowConditions(input);
  const row = ROW_ORDER.find((r) => conditions[r]) ?? 'R';
  const base = ROW_VIEW[row];
  const label =
    row === 3 ? (input.primaryIsCrash ? 'Crash found' : 'Finding recorded') : base.label;
  const action =
    row === 2
      ? input.latestTerminal?.status === 'BASELINE_FAILED'
        ? 'CONTINUE_EXAMINATION'
        : 'NEW_EXAMINATION'
      : base.action;
  return {
    row,
    view: {
      step: base.step as JourneyView['step'],
      label,
      action: action as JourneyView['action'],
      actionDisabled: input.running,
    },
  };
}

const seen = new Set<string>();

// Feature: sanitarium-chaos, Property 43: The journey step is a function of recorded data and follows the table order
// **Validates: Requirements 27.21, 27.22, 27.34, 27.35, 27.38**
describe('Property 43: The journey step is a function of recorded data and follows the table order', () => {
  it('returns the first holding row from 7 down to 1 (or R), with running changing only actionDisabled', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const view = deriveJourneyStep(input);
        const { row, view: expected } = oracle(input);

        // The returned step is the first holding row; no higher row holds (table order).
        expect(view).toEqual({
          ...expected,
          text: `Step ${expected.step} of 7: ${expected.label}`,
        });
        const conditions = rowConditions(input);
        const index = row === 'R' ? ROW_ORDER.length : ROW_ORDER.indexOf(row);
        for (const higher of ROW_ORDER.slice(0, index)) expect(conditions[higher]).toBe(false);
        if (row !== 'R') expect(conditions[row]).toBe(true);

        // Step-3 label depends only on primaryIsCrash.
        if (view.step === 3) {
          const flipped = deriveJourneyStep({ ...input, primaryIsCrash: !input.primaryIsCrash });
          expect(flipped.step).toBe(3);
          expect(flipped.label).toBe(input.primaryIsCrash ? 'Finding recorded' : 'Crash found');
        }

        // actionDisabled equals running, and running changes nothing else.
        expect(view.actionDisabled).toBe(input.running);
        expect(deriveJourneyStep({ ...input, running: !input.running })).toEqual({
          ...view,
          actionDisabled: !input.running,
        });

        // Equal inputs give equal views. A NOT_COVERED Verify Cure records no attempt and a
        // no-op reset changes no field, so both leave an equal input and the same step.
        expect(deriveJourneyStep(JSON.parse(JSON.stringify(input)) as JourneyInput)).toEqual(view);

        seen.add(String(row));
      }),
      { numRuns: 100 },
    );
    // The generators reach every row and the residual row.
    expect([...seen].sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', 'R']);
  });
});
