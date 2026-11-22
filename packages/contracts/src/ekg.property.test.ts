import fc from 'fast-check';
import { BASE_MS, ekgInputArb as inputArb } from './ekg.fixture';
import {
  EKG_RESET_TEXT,
  EKG_TEXT,
  WHISPER_ATMOSPHERE,
  WHISPER_UNKNOWN_TEST,
  deriveEkgState,
  deriveWhispers,
  type EkgInput,
  type EkgPointKind,
  type FailureClass,
  type WhisperInput,
} from './index';

const WHISPER_CLASSES: FailureClass[] = [
  'VALID_REJECTION',
  'UNEXPECTED_CRASH',
  'IMPROPER_VALIDATION',
  'SUSPICIOUS_ACCEPTANCE',
  'POTENTIAL_SECURITY_ISSUE',
];

/**
 * Recorded findings of one Examination with their TestCases. Some TestCases are missing
 * from the view, and findings come from the current or an earlier reset epoch.
 */
const whisperInputArb: fc.Arbitrary<WhisperInput> = fc
  .record({
    currentResetEpoch: fc.nat({ max: 2 }),
    findings: fc.uniqueArray(
      fc.record({
        id: fc.uuid(),
        testCaseId: fc.uuid(),
        failureClass: fc.constantFrom(...WHISPER_CLASSES),
        isPrimary: fc.boolean(),
        resetEpoch: fc.nat({ max: 2 }),
        actual: fc.record({ status: fc.integer({ min: 100, max: 599 }) }),
      }),
      { maxLength: 10, selector: (f) => f.id },
    ),
    names: fc.array(fc.option(fc.string({ minLength: 1, maxLength: 80 }), { nil: null }), {
      maxLength: 10,
    }),
  })
  .map(({ currentResetEpoch, findings, names }) => ({
    currentResetEpoch,
    findings,
    testCases: findings.flatMap((f, i) => {
      const name = names[i];
      return name === undefined || name === null ? [] : [{ id: f.testCaseId, name }];
    }),
  }));

/** Whisper clause: every whisper references an existing finding or is tagged decorative. */
function checkWhispers(input: WhisperInput): void {
  const whispers = deriveWhispers(input);
  expect(deriveWhispers(input)).toEqual(whispers);
  const byId = new Map(input.findings.map((f) => [f.id, f]));
  const names = new Map(input.testCases.map((t) => [t.id, t.name]));
  for (const w of whispers) {
    if (w.findingId === null) {
      expect(w.tag).toBe('ATMOSPHERE');
      expect(w.text).toBe(WHISPER_ATMOSPHERE);
      continue;
    }
    expect(w.tag).toBe('FROM_FINDINGS');
    const finding = byId.get(w.findingId);
    expect(finding).toBeDefined();
    if (finding === undefined) continue;
    expect(finding.failureClass).not.toBe('VALID_REJECTION');
    expect(finding.resetEpoch).toBeGreaterThanOrEqual(input.currentResetEpoch);
    expect(w.text).toContain(`"${names.get(finding.testCaseId) ?? WHISPER_UNKNOWN_TEST}"`);
    expect(w.text).toContain(`returned ${finding.actual.status}.`);
  }
  // Exactly one whisper per eligible finding, and exactly one ambient line.
  const eligible = input.findings.filter(
    (f) => f.failureClass !== 'VALID_REJECTION' && f.resetEpoch >= input.currentResetEpoch,
  );
  const linked = whispers.flatMap((w) => (w.findingId === null ? [] : [w.findingId]));
  expect([...linked].sort()).toEqual(eligible.map((f) => f.id).sort());
  expect(whispers.filter((w) => w.findingId === null)).toHaveLength(1);
}

// The oracle restates design 4.3.4 over one merged, time-ordered table of recorded events
// (Examination results, Verify Cure replays and attempts). It does not call ekg.ts helpers.
// The recorded-data generators live in ekg.fixture.ts (shared with Property 42); the
// coverage check after the run fails if any state or the reset variant is missed.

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
// The whisper clause (task 5.9): every whisper references an existing finding of the
// current reset epoch and quotes its recorded status, or is the ambient line tagged
// decorative ("atmosphere").
describe('Property 33: EKG state and whispers derive only from recorded data', () => {
  it('is deterministic, ignores non-recorded fields and the clock, matches the ordered-table oracle, and whispers reference findings', () => {
    fc.assert(
      fc.property(
        inputArb.chain((input) =>
          fc.tuple(
            fc.constant(input),
            fc.shuffledSubarray([...(input.verifications ?? []).keys()], {
              minLength: (input.verifications ?? []).length,
            }),
            fc.integer({ min: 0, max: 4_000_000_000_000 }),
            whisperInputArb,
          ),
        ),
        ([input, order, laterClock, whisperInput]) => {
          jest.setSystemTime(BASE_MS);
          checkWhispers(whisperInput);
          jest.setSystemTime(laterClock);
          checkWhispers(whisperInput);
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
