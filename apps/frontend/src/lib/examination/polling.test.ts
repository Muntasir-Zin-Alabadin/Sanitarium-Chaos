import { ApiError } from '@/lib/api/api-error';
import { completedView } from './__fixtures__/examination';
import {
  POLLING,
  pollReducer,
  pollResponseFromError,
  runPolling,
  slowdownDelayMs,
  startPolling,
  type PollResponse,
  type PollState,
} from './polling';

/** Fake clock: sleep advances time; `getExamination` replays scripted answers. */
function harness(script: Array<PollResponse | 'view-running' | 'view-terminal'>, latencyMs = 0) {
  let clock = 1000;
  const sentAt: number[] = [];
  const deps = {
    now: () => clock,
    sleep: (ms: number) => {
      clock += ms;
      return Promise.resolve();
    },
    getExamination: () => {
      sentAt.push(clock);
      clock += latencyMs;
      const next = script.shift();
      if (next === undefined || next === 'view-running') {
        return Promise.resolve(completedView({ status: 'RUNNING' }));
      }
      if (next === 'view-terminal') return Promise.resolve(completedView());
      if (next.kind === 'status') return Promise.resolve(completedView({ status: next.status }));
      const path = '/examinations/x';
      if (next.kind === 'http') {
        return Promise.reject(
          new ApiError({
            kind: 'http',
            method: 'GET',
            path,
            status: next.status,
            ...(next.retryAfterSeconds === undefined
              ? {}
              : { retryAfterSeconds: next.retryAfterSeconds }),
          }),
        );
      }
      return Promise.reject(new ApiError({ kind: next.kind, method: 'GET', path }));
    },
  };
  return { deps, sentAt, start: 1000 };
}

describe('startPolling', () => {
  it('schedules the first check one interval after an observed RUNNING status', () => {
    expect(startPolling('RUNNING', 0)).toMatchObject({
      phase: 'WAITING',
      nextPollAtMs: POLLING.intervalMs,
      polls: 0,
    });
  });

  it.each(['COMPLETED', 'BASELINE_FAILED', 'INTERRUPTED', 'ABORTED_TIMEOUT'] as const)(
    'never polls after a terminal %s status',
    (status) => {
      expect(startPolling(status, 0)).toMatchObject({ phase: 'STOPPED', stopReason: 'TERMINAL' });
    },
  );
});

describe('pollReducer', () => {
  const inFlight = (state: PollState, now: number) => pollReducer(state, { type: 'DUE', now });

  it('does not send a check before it is due', () => {
    const state = startPolling('RUNNING', 0);
    expect(inFlight(state, 1499)).toBe(state);
    expect(inFlight(state, 1500)).toMatchObject({ phase: 'IN_FLIGHT', polls: 1 });
  });

  it('backs off on 429 and 503 and honors a longer Retry-After', () => {
    let state = inFlight(startPolling('RUNNING', 0), 1500);
    state = pollReducer(state, {
      type: 'RESPONSE',
      now: 1600,
      response: { kind: 'http', status: 429 },
    });
    expect(state).toMatchObject({ slowdown: 'capacity', delayMs: 3000, nextPollAtMs: 4600 });
    state = pollReducer(inFlight(state, 4600), {
      type: 'RESPONSE',
      now: 4600,
      response: { kind: 'http', status: 503, retryAfterSeconds: 30 },
    });
    expect(state).toMatchObject({ backoffStep: 2, delayMs: 30_000, nextPollAtMs: 34_600 });
  });

  it('returns to the 1.5 s interval after a RUNNING answer', () => {
    let state = inFlight(startPolling('RUNNING', 0), 1500);
    state = pollReducer(state, { type: 'RESPONSE', now: 1500, response: { kind: 'timeout' } });
    expect(state).toMatchObject({ slowdown: 'connection', delayMs: 3000 });
    state = pollReducer(inFlight(state, 4500), {
      type: 'RESPONSE',
      now: 4500,
      response: { kind: 'status', status: 'RUNNING' },
    });
    expect(state).toMatchObject({ slowdown: null, backoffStep: 0, delayMs: POLLING.intervalMs });
  });

  it('stops at a terminal status, on 401, 404 and other client errors', () => {
    const sent = inFlight(startPolling('RUNNING', 0), 1500);
    const stopWith = (response: PollResponse) =>
      pollReducer(sent, { type: 'RESPONSE', now: 1500, response }).stopReason;
    expect(stopWith({ kind: 'status', status: 'INTERRUPTED' })).toBe('TERMINAL');
    expect(stopWith({ kind: 'http', status: 401 })).toBe('SESSION_EXPIRED');
    expect(stopWith({ kind: 'http', status: 404 })).toBe('NOT_FOUND');
    expect(stopWith({ kind: 'http', status: 409 })).toBe('FAILED');
    expect(stopWith({ kind: 'invalid_response' })).toBe('FAILED');
  });

  it('stops when the next check would fall after 150 s', () => {
    let state = startPolling('RUNNING', 0);
    state = inFlight({ ...state, nextPollAtMs: 148_000 }, 148_000);
    state = pollReducer(state, {
      type: 'RESPONSE',
      now: 149_000,
      response: { kind: 'status', status: 'RUNNING' },
    });
    expect(state).toMatchObject({ phase: 'STOPPED', stopReason: 'MAX_DURATION' });
  });

  it('caps the grown delay at 30 s', () => {
    expect([1, 2, 3, 4, 5, 9].map((s) => slowdownDelayMs(s))).toEqual([
      3000, 6000, 12_000, 24_000, 30_000, 30_000,
    ]);
    expect(slowdownDelayMs(1, 45)).toBe(45_000);
  });
});

describe('runPolling', () => {
  it('polls every 1.5 s while RUNNING and stops at the terminal answer', async () => {
    const { deps, sentAt, start } = harness(['view-running', 'view-running', 'view-terminal']);
    const final = await runPolling('x', 'RUNNING', deps);
    expect(final).toMatchObject({ stopReason: 'TERMINAL', lastStatus: 'COMPLETED', polls: 3 });
    expect(sentAt).toEqual([start + 1500, start + 3000, start + 4500]);
  });

  it('sends nothing for a terminal start status', async () => {
    const { deps, sentAt } = harness([]);
    expect((await runPolling('x', 'COMPLETED', deps)).polls).toBe(0);
    expect(sentAt).toEqual([]);
  });

  it('never sends a check later than 150 s after the start', async () => {
    const { deps, sentAt, start } = harness([], 200);
    const final = await runPolling('x', 'RUNNING', deps);
    expect(final.stopReason).toBe('MAX_DURATION');
    expect(Math.max(...sentAt) - start).toBeLessThanOrEqual(POLLING.maxMs);
  });

  it('stops without a request when cancelled', async () => {
    const { deps, sentAt } = harness([]);
    await runPolling('x', 'RUNNING', { ...deps, cancelled: () => true });
    expect(sentAt).toEqual([]);
  });

  it('maps client errors to responses', () => {
    const http = new ApiError({
      kind: 'http',
      method: 'GET',
      path: '/x',
      status: 503,
      retryAfterSeconds: 7,
      error: { code: 'CAPACITY', message: 'x' },
    });
    expect(pollResponseFromError(http)).toEqual({
      kind: 'http',
      status: 503,
      retryAfterSeconds: 7,
      code: 'CAPACITY',
    });
    expect(pollResponseFromError(new Error('x'))).toEqual({ kind: 'invalid_response' });
  });
});
