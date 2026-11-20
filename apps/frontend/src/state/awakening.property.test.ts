import fc from 'fast-check';
import {
  gateReducer,
  initialGateState,
  type CallOutcome,
  type GateEvent,
  type GateState,
} from './awakening';

// The oracle restates design 3.10 and Req 21.5, 21.6, 21.13 with its own constants; it
// does not call the module's classification or backoff helpers. The clock (`now`) and the
// jitter source (`random`) are injected through the events by the driver below.
const INITIAL_MS = 1000;
const FACTOR = 1.6;
const CAP_MS = 8000;
const JITTER = 0.2;
const MAX_WAIT_MS = 120_000;
const WAKING_STATUSES = new Set([429, 502, 503, 504]);

type SessionOutcome = Extract<GateEvent, { type: 'SESSION_RESULT' }>['outcome'];

const retryAfter = fc.option(fc.integer({ min: 0, max: 90 }), { nil: undefined });
const withRetryAfter = (status: number, seconds: number | undefined, extra = {}): CallOutcome => ({
  kind: 'http',
  status,
  ...extra,
  ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }),
});

const otherStatus = fc
  .integer({ min: 100, max: 599 })
  .filter((s) => s !== 200 && !WAKING_STATUSES.has(s));

const probeOutcome: fc.Arbitrary<CallOutcome> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<CallOutcome>({ kind: 'http', status: 200 }) },
  {
    weight: 6,
    arbitrary: fc.constantFrom(502, 503, 504).map((status) => withRetryAfter(status, undefined)),
  },
  { weight: 3, arbitrary: retryAfter.map((s) => withRetryAfter(429, s)) },
  { weight: 2, arbitrary: otherStatus.map((status) => withRetryAfter(status, undefined)) },
  {
    weight: 6,
    arbitrary: fc.boolean().map<CallOutcome>((offline) => ({ kind: 'network', offline })),
  },
  { weight: 4, arbitrary: fc.constant<CallOutcome>({ kind: 'timeout' }) },
  { weight: 1, arbitrary: fc.constant<CallOutcome>({ kind: 'invalid_response', status: 200 }) },
);

const sessionOutcome: fc.Arbitrary<SessionOutcome> = fc.oneof(
  { weight: 3, arbitrary: fc.constant<SessionOutcome>({ kind: 'ok' }) },
  { weight: 2, arbitrary: retryAfter.map((s) => withRetryAfter(429, s, { code: 'RATE_LIMITED' })) },
  { weight: 2, arbitrary: retryAfter.map((s) => withRetryAfter(503, s, { code: 'CAPACITY' })) },
  { weight: 2, arbitrary: fc.constant(withRetryAfter(503, 3, { code: 'NOT_READY' })) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(502, 504).map((status) => withRetryAfter(status, undefined)),
  },
  { weight: 2, arbitrary: fc.constant<SessionOutcome>({ kind: 'network' }) },
  { weight: 1, arbitrary: fc.constant<SessionOutcome>({ kind: 'timeout' }) },
  { weight: 1, arbitrary: fc.constant(withRetryAfter(500, undefined, { code: 'INTERNAL_ERROR' })) },
);

const step = fc.record({
  probe: probeOutcome,
  session: sessionOutcome,
  /** Time the probe or request took before its result arrived (probe timeout is 10 s). */
  durationMs: fc.integer({ min: 0, max: 10_000 }),
  random: fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
});

const nominal = (n: number) => Math.min(CAP_MS, INITIAL_MS * FACTOR ** n);

const isCapacity = (o: SessionOutcome) =>
  o.kind === 'http' && (o.status === 429 || (o.status === 503 && o.code === 'CAPACITY'));

// Feature: sanitarium-chaos, Property 34: The Awakening machine backs off within bounds and classifies waking correctly
// **Validates: Requirements 21.5, 21.6, 21.13**
describe('Property 34: The Awakening machine backs off within bounds and classifies waking correctly', () => {
  it('backs off within bounds, fails only after the total wait, classifies waking and honors Retry-After', () => {
    fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 60 }), (steps) => {
        let now = 1_000_000;
        let state: GateState = gateReducer(initialGateState(), { type: 'START', now });
        // Oracle view of the current cycle.
        // null: no waking spell yet since the Backend last answered (after CAPACITY).
        let cycleStart: number | null = now;
        let wakingCount = 0;
        let previousBackoff = 0;
        let sumOfWaits = 0;
        let pendingProbeAfter = 0; // earliest clock value for the next probe (Retry-After)
        let index = 0;
        let guard = 0;

        const resetCycle = (at: number | null) => {
          cycleStart = at;
          wakingCount = 0;
          previousBackoff = 0;
          sumOfWaits = 0;
          pendingProbeAfter = 0;
        };

        /** Checks one transition into WAKING or FAILED caused by a waking outcome at `now`. */
        const checkWaking = (next: GateState, outcome: CallOutcome) => {
          expect(['WAKING', 'FAILED']).toContain(next.status);
          cycleStart ??= now;
          if (next.status === 'FAILED') {
            expect(now - cycleStart).toBeGreaterThanOrEqual(MAX_WAIT_MS);
            return;
          }
          const offline = outcome.kind === 'network' && outcome.offline === true;
          const backoff = next.lastBackoffMs;
          // Non-decreasing up to the cap, within the jitter band of 1 s x 1.6^n.
          expect(backoff).toBeGreaterThanOrEqual(previousBackoff);
          expect(backoff).toBeLessThanOrEqual(CAP_MS);
          if (offline) {
            expect(backoff).toBe(CAP_MS);
          } else {
            const n = wakingCount;
            expect(backoff).toBeGreaterThanOrEqual(Math.floor(nominal(n) * (1 - JITTER)));
            expect(backoff).toBeLessThanOrEqual(
              Math.max(previousBackoff, Math.min(CAP_MS, Math.ceil(nominal(n) * (1 + JITTER)))),
            );
          }
          const wait = next.waitMs ?? -1;
          expect(wait).toBeGreaterThan(0);
          const retryAfterMs =
            outcome.kind === 'http' &&
            outcome.status === 429 &&
            outcome.retryAfterSeconds !== undefined
              ? outcome.retryAfterSeconds * 1000
              : 0;
          // The wait never pushes the cycle past the maximum total wait.
          expect(sumOfWaits + wait).toBeLessThanOrEqual(MAX_WAIT_MS);
          expect(wait).toBeLessThanOrEqual(Math.max(backoff, retryAfterMs));
          pendingProbeAfter = now + retryAfterMs;
          previousBackoff = backoff;
          wakingCount += 1;
          sumOfWaits += wait;
        };

        while (index < steps.length && guard < 500) {
          guard += 1;
          const input = steps[index];
          if (input === undefined) break;
          switch (state.status) {
            case 'CHECKING': {
              index += 1;
              now += input.durationMs;
              const next = gateReducer(state, {
                type: 'PROBE_RESULT',
                seq: state.seq,
                outcome: input.probe,
                now,
                random: input.random,
              });
              if (input.probe.kind === 'http' && input.probe.status === 200) {
                expect(next.status).toBe('READY'); // HTTP 200 always opens the gate
              } else {
                // Network errors, timeouts, 429, 502, 503, 504 (and any other status) mean waking.
                expect(next.status).not.toBe('READY');
                checkWaking(next, input.probe);
              }
              state = next;
              break;
            }
            case 'WAKING': {
              now += state.waitMs ?? 0;
              const next = gateReducer(state, { type: 'WAIT_ELAPSED', seq: state.seq, now });
              expect(['CHECKING', 'FAILED']).toContain(next.status);
              if (next.status === 'CHECKING') {
                // Retry-After honored: no probe before it ends.
                expect(now).toBeGreaterThanOrEqual(pendingProbeAfter);
                expect(now - (cycleStart ?? now)).toBeLessThan(MAX_WAIT_MS);
              } else {
                expect(sumOfWaits).toBeLessThanOrEqual(MAX_WAIT_MS);
                expect(now - (cycleStart ?? now)).toBeGreaterThanOrEqual(MAX_WAIT_MS);
              }
              state = next;
              break;
            }
            case 'FAILED': {
              index += 1;
              now += input.durationMs;
              state = gateReducer(state, { type: 'RETRY', now });
              expect(state.status).toBe('CHECKING');
              resetCycle(now);
              break;
            }
            case 'READY': {
              state = gateReducer(state, { type: 'OPEN', seq: state.seq });
              expect(state.status).toBe('SESSION_INIT');
              break;
            }
            case 'SESSION_INIT': {
              index += 1;
              now += input.durationMs;
              const outcome = input.session;
              const next = gateReducer(state, {
                type: 'SESSION_RESULT',
                seq: state.seq,
                outcome,
                now,
                random: input.random,
              });
              if (outcome.kind === 'ok') {
                expect(next.status).toBe('ACTIVE');
              } else if (isCapacity(outcome)) {
                // Req 21.13: capacity notice, retry after Retry-After, never a tight loop.
                expect(next.status).toBe('CAPACITY');
                const seconds = outcome.kind === 'http' ? outcome.retryAfterSeconds : undefined;
                expect(next.waitMs ?? 0).toBeGreaterThanOrEqual(
                  seconds === undefined ? INITIAL_MS : Math.max(INITIAL_MS, seconds * 1000),
                );
              } else {
                checkWaking(next, outcome);
              }
              state = next;
              break;
            }
            case 'CAPACITY': {
              now += state.waitMs ?? 0;
              state = gateReducer(state, { type: 'WAIT_ELAPSED', seq: state.seq, now });
              expect(state.status).toBe('SESSION_INIT');
              resetCycle(null); // the Backend answered, so a later waking spell starts a new cycle
              break;
            }
            case 'ACTIVE':
              return;
          }
          // The machine's own accounting agrees with the oracle and stays in bounds.
          expect(state.totalWaitMs).toBeLessThanOrEqual(MAX_WAIT_MS);
        }
      }),
    );
  });
});
