import fc from 'fast-check';
import type { ExaminationStatus } from '@sanitarium/contracts';
import { ApiError } from '@/lib/api/api-error';
import { completedView } from './__fixtures__/examination';
import { runPolling, type PollStopReason } from './polling';

// The oracle restates Req 29.7 to 29.9 and design 4.3.2 with its own constants; it does
// not call the module's reducer or backoff helper. The driver `runPolling` runs with an
// injected fake clock (sleep advances it) and a scripted `getExamination`.
const INTERVAL_MS = 1500;
const MAX_MS = 150_000;
const BACKOFF_CAP_MS = 30_000;
const TERMINAL: readonly ExaminationStatus[] = [
  'COMPLETED',
  'BASELINE_FAILED',
  'INTERRUPTED',
  'ABORTED_TIMEOUT',
];

type Answer =
  | { kind: 'status'; status: ExaminationStatus }
  | { kind: 'http'; status: number; retryAfterSeconds?: number }
  | { kind: 'network' }
  | { kind: 'timeout' }
  | { kind: 'invalid_response' };

interface Step {
  answer: Answer;
  /** Time the status check took before its answer arrived (a GET may take up to 30 s). */
  latencyMs: number;
}

const retryAfter = fc.option(fc.integer({ min: 0, max: 90 }), { nil: undefined });
const http = (status: number, seconds: number | undefined): Answer => ({
  kind: 'http',
  status,
  ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }),
});

const answer: fc.Arbitrary<Answer> = fc.oneof(
  { weight: 12, arbitrary: fc.constant<Answer>({ kind: 'status', status: 'RUNNING' }) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(...TERMINAL).map<Answer>((status) => ({ kind: 'status', status })),
  },
  {
    weight: 5,
    arbitrary: fc.tuple(fc.constantFrom(429, 503), retryAfter).map(([s, r]) => http(s, r)),
  },
  {
    weight: 2,
    arbitrary: fc.tuple(fc.constantFrom(500, 502, 504), retryAfter).map(([s, r]) => http(s, r)),
  },
  { weight: 3, arbitrary: fc.constant<Answer>({ kind: 'network' }) },
  { weight: 2, arbitrary: fc.constant<Answer>({ kind: 'timeout' }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(400, 401, 404, 409).map((s) => http(s, undefined)),
  },
  { weight: 1, arbitrary: fc.constant<Answer>({ kind: 'invalid_response' }) },
);

const step: fc.Arbitrary<Step> = fc.record({
  answer,
  latencyMs: fc.oneof(
    fc.integer({ min: 0, max: 400 }),
    fc.integer({ min: 0, max: 30_000 }),
    fc.constant(0),
  ),
});

const startStatus = fc.oneof(
  { weight: 8, arbitrary: fc.constant<ExaminationStatus>('RUNNING') },
  { weight: 1, arbitrary: fc.constantFrom(...TERMINAL) },
);

/** Oracle classification of one answer. */
function classify(a: Answer): 'running' | 'terminal' | 'slow' | 'stop' {
  switch (a.kind) {
    case 'status':
      return a.status === 'RUNNING' ? 'running' : 'terminal';
    case 'http':
      if (a.status === 429 || a.status === 503 || a.status >= 500) return 'slow';
      return 'stop';
    case 'network':
    case 'timeout':
      return 'slow';
    case 'invalid_response':
      return 'stop';
  }
}

function oracleStopReason(a: Answer): PollStopReason {
  if (a.kind === 'status') return 'TERMINAL';
  if (a.kind === 'http' && a.status === 401) return 'SESSION_EXPIRED';
  if (a.kind === 'http' && a.status === 404) return 'NOT_FOUND';
  return 'FAILED';
}

interface Expected {
  sends: number[];
  stopReason: PollStopReason;
}

/** Independent model: when each status check is sent and why polling stops. */
function expectedSchedule(start: ExaminationStatus, t0: number, script: readonly Step[]): Expected {
  if (start !== 'RUNNING') return { sends: [], stopReason: 'TERMINAL' };
  const sends: number[] = [];
  let next = t0 + INTERVAL_MS;
  let slowInRow = 0;
  for (let i = 0; ; i += 1) {
    sends.push(next);
    const item = script[i] ?? { answer: { kind: 'status', status: 'RUNNING' }, latencyMs: 0 };
    const answeredAt = next + item.latencyMs;
    const kind = classify(item.answer);
    if (kind === 'terminal' || kind === 'stop') {
      return { sends, stopReason: oracleStopReason(item.answer) };
    }
    let delay = INTERVAL_MS;
    if (kind === 'slow') {
      slowInRow += 1;
      const grown = Math.min(BACKOFF_CAP_MS, INTERVAL_MS * 2 ** slowInRow);
      const seconds = item.answer.kind === 'http' ? (item.answer.retryAfterSeconds ?? 0) : 0;
      delay = Math.max(grown, seconds * 1000);
    } else {
      slowInRow = 0;
    }
    // No status check is sent more than the maximum duration after polling started.
    if (answeredAt + delay - t0 > MAX_MS) return { sends, stopReason: 'MAX_DURATION' };
    next = answeredAt + delay;
  }
}

function throwFor(a: Exclude<Answer, { kind: 'status' }>): never {
  const path = '/examinations/x';
  if (a.kind === 'http') {
    throw new ApiError({
      kind: 'http',
      method: 'GET',
      path,
      status: a.status,
      ...(a.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: a.retryAfterSeconds }),
    });
  }
  throw new ApiError({ kind: a.kind, method: 'GET', path });
}

// Feature: sanitarium-chaos, Property 35: The polling controller polls only while RUNNING and backs off
// **Validates: Requirements 29.7, 29.8, 29.9**
describe('Property 35: The polling controller polls only while RUNNING and backs off', () => {
  it('polls only while RUNNING, every 1.5 s, backs off on 429/503, honors Retry-After and stops at a terminal status or 150 s', async () => {
    // Non-vacuity: every stop path and a Retry-After longer than the backoff must occur.
    const seen = { maxDuration: 0, terminalAfterPolls: 0, terminalStart: 0, retryAfterWins: 0 };
    await fc.assert(
      fc.asyncProperty(
        startStatus,
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.array(step, { maxLength: 60 }),
        async (start, t0, script) => {
          let clock = t0;
          const sent: Array<{ at: number; step: Step }> = [];
          // After the script ends the Examination keeps running, so the 150 s limit is reached.
          const runningStep: Step = { answer: { kind: 'status', status: 'RUNNING' }, latencyMs: 0 };
          const final = await runPolling('x', start, {
            now: () => clock,
            sleep: (ms) => {
              expect(ms).toBeGreaterThan(0);
              clock += ms;
              return Promise.resolve();
            },
            getExamination: (id) => {
              expect(id).toBe('x');
              const item = script[sent.length] ?? runningStep;
              sent.push({ at: clock, step: item });
              clock += item.latencyMs;
              if (item.answer.kind === 'status') {
                return Promise.resolve(completedView({ status: item.answer.status }));
              }
              const failing = item.answer;
              return Promise.resolve().then(() => throwFor(failing));
            },
          });

          const expected = expectedSchedule(start, t0, script);
          // Exact schedule and stop reason.
          expect(sent.map((s) => s.at)).toEqual(expected.sends);
          expect(final.phase).toBe('STOPPED');
          expect(final.stopReason).toBe(expected.stopReason);
          expect(final.polls).toBe(sent.length);

          // Req 29.8: nothing is sent after a terminal start status.
          if (start !== 'RUNNING') expect(sent).toHaveLength(0);
          // Req 29.7: never later than the maximum duration after the start.
          for (const s of sent) expect(s.at - t0).toBeLessThanOrEqual(MAX_MS);
          // The first check follows the observed RUNNING status by one interval.
          if (sent.length > 0) expect(sent[0]?.at).toBe(t0 + INTERVAL_MS);

          let previousGap = 0;
          let previousSlow = false;
          let previousRetryMs = 0;
          sent.forEach((s, i) => {
            const nextSend = sent[i + 1];
            const kind = classify(s.step.answer);
            if (nextSend === undefined) return;
            // Polls only while the last observed status is RUNNING: a terminal or stopping
            // answer is never followed by another check.
            expect(kind === 'running' || kind === 'slow').toBe(true);
            const gap = nextSend.at - (s.at + s.step.latencyMs);
            if (kind === 'running') {
              expect(gap).toBe(INTERVAL_MS);
            } else {
              // Req 29.9: 429/503 (and lost answers) lengthen the interval, within bounds,
              // and Retry-After is honored.
              const seconds = s.step.answer.kind === 'http' ? s.step.answer.retryAfterSeconds : 0;
              const retryMs = (seconds ?? 0) * 1000;
              expect(gap).toBeGreaterThan(INTERVAL_MS);
              expect(gap).toBeGreaterThanOrEqual(retryMs);
              expect(gap).toBeLessThanOrEqual(Math.max(BACKOFF_CAP_MS, retryMs));
              if (retryMs > BACKOFF_CAP_MS) seen.retryAfterWins += 1;
              // Consecutive slowdowns never shorten the backoff (both without Retry-After).
              if (previousSlow && retryMs === 0 && previousRetryMs === 0) {
                expect(gap).toBeGreaterThanOrEqual(previousGap);
              }
              previousRetryMs = retryMs;
            }
            previousGap = gap;
            previousSlow = kind === 'slow';
          });

          // The last check's answer explains the stop.
          const last = sent.at(-1);
          if (last !== undefined && expected.stopReason !== 'MAX_DURATION') {
            expect(classify(last.step.answer)).not.toBe('running');
          }
          if (final.stopReason === 'MAX_DURATION') seen.maxDuration += 1;
          if (final.stopReason === 'TERMINAL' && sent.length > 0) seen.terminalAfterPolls += 1;
          if (start !== 'RUNNING') seen.terminalStart += 1;
        },
      ),
      { numRuns: 100 },
    );
    expect(seen.maxDuration).toBeGreaterThan(0);
    expect(seen.terminalAfterPolls).toBeGreaterThan(0);
    expect(seen.terminalStart).toBeGreaterThan(0);
    expect(seen.retryAfterWins).toBeGreaterThan(0);
  });
});
