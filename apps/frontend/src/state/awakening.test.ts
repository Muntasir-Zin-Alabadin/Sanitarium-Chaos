import { ApiError } from '@/lib/api/api-error';
import {
  AWAKENING,
  AWAKENING_MESSAGES,
  AWAKENING_TITLE,
  capacityDelayMs,
  classifyProbe,
  describeGateError,
  gateReducer,
  initialGateState,
  nextBackoffMs,
  outcomeFromError,
  type CallOutcome,
  type GateEvent,
  type GateState,
} from './awakening';

const started = () => gateReducer(initialGateState(), { type: 'START', now: 0 });

function probe(state: GateState, outcome: CallOutcome, now: number, random = 0.5): GateState {
  return gateReducer(state, { type: 'PROBE_RESULT', seq: state.seq, outcome, now, random });
}

function elapse(state: GateState, now: number): GateState {
  return gateReducer(state, { type: 'WAIT_ELAPSED', seq: state.seq, now });
}

function session(
  state: GateState,
  outcome: Extract<GateEvent, { type: 'SESSION_RESULT' }>['outcome'],
  now: number,
  random = 0.5,
): GateState {
  return gateReducer(state, { type: 'SESSION_RESULT', seq: state.seq, outcome, now, random });
}

const http = (status: number, extra: Partial<Extract<CallOutcome, { kind: 'http' }>> = {}) =>
  ({ kind: 'http', status, ...extra }) as const;

function toSessionInit(): GateState {
  const ready = probe(started(), http(200), 100);
  return gateReducer(ready, { type: 'OPEN', seq: ready.seq });
}

describe('Awakening texts', () => {
  it('uses the exact title and the three messages of Req 21.2 and 21.3', () => {
    expect(AWAKENING_TITLE).toBe('Awakening Facility Telemetry Systems...');
    expect(AWAKENING_MESSAGES).toEqual([
      'Establishing secure facility connection',
      'Calibrating patient telemetry',
      'Connecting diagnostic systems',
    ]);
  });
});

describe('classifyProbe', () => {
  it.each([
    [http(200), true, undefined],
    [http(502), false, 'http_502'],
    [http(503), false, 'http_503'],
    [http(504), false, 'http_504'],
    [http(429), false, 'http_429'],
    [http(500), false, 'unexpected'],
    [http(404), false, 'unexpected'],
    [{ kind: 'network' } as const, false, 'network'],
    [{ kind: 'network', offline: true } as const, false, 'offline'],
    [{ kind: 'timeout' } as const, false, 'timeout'],
    [{ kind: 'invalid_response', status: 200 } as const, false, 'unexpected'],
  ])('%j -> ready %s, category %s', (outcome, ready, category) => {
    const result = classifyProbe(outcome);
    expect(result.ready).toBe(ready);
    if (!result.ready) expect(result.error.category).toBe(category);
  });

  it('carries Retry-After only for 429', () => {
    expect(classifyProbe(http(429, { retryAfterSeconds: 7 }))).toMatchObject({
      retryAfterMs: 7000,
    });
    expect(classifyProbe(http(503, { retryAfterSeconds: 3 }))).not.toHaveProperty('retryAfterMs');
  });
});

describe('backoff', () => {
  it('starts at 1 s plus or minus 20 % and grows by 1.6 up to the 8 s cap', () => {
    expect(nextBackoffMs(0, 0, 0)).toBe(800);
    expect(nextBackoffMs(0, 0, 0.5)).toBe(1000);
    expect(nextBackoffMs(0, 0, 1)).toBe(1200);
    expect(nextBackoffMs(1, 0, 0.5)).toBe(1600);
    expect(nextBackoffMs(10, 0, 1)).toBe(8000);
    expect(nextBackoffMs(10, 0, 0)).toBe(6400);
  });

  it('never goes below the previous delay and uses the cap while offline', () => {
    expect(nextBackoffMs(10, 7900, 0)).toBe(7900);
    expect(nextBackoffMs(0, 0, 0.5, true)).toBe(8000);
  });

  it('capacity waits honor Retry-After and grow', () => {
    expect(capacityDelayMs(0, 30_000, 0)).toBe(30_000);
    expect(capacityDelayMs(1, 30_000, 0)).toBe(48_000);
    expect(capacityDelayMs(9, 30_000, 1)).toBe(120_000);
    expect(capacityDelayMs(0, undefined, 0)).toBe(AWAKENING.capacityDefaultRetryAfterMs);
    expect(capacityDelayMs(3, 300_000, 1)).toBe(300_000);
  });
});

describe('gateReducer', () => {
  it('starts in CHECKING and START only stamps the first cycle', () => {
    const s = started();
    expect(s.status).toBe('CHECKING');
    expect(s.cycleStartedAtMs).toBe(0);
    expect(gateReducer(s, { type: 'START', now: 50 })).toBe(s);
  });

  it('goes CHECKING -> READY -> SESSION_INIT -> ACTIVE and clears the cycle', () => {
    const init = toSessionInit();
    expect(init.status).toBe('SESSION_INIT');
    const active = session(init, { kind: 'ok' }, 200);
    expect(active.status).toBe('ACTIVE');
    expect(active.cycleStartedAtMs).toBeNull();
    expect(active.attempts).toBe(0);
  });

  it('waits with backoff on 503 and probes again after the wait', () => {
    const waking = probe(started(), http(503), 300);
    expect(waking.status).toBe('WAKING');
    expect(waking.waitMs).toBe(1000);
    expect(waking.lastError).toEqual({ category: 'http_503', status: 503 });
    const checking = elapse(waking, 1300);
    expect(checking.status).toBe('CHECKING');
  });

  it('honors Retry-After on a 429 probe', () => {
    const waking = probe(started(), http(429, { retryAfterSeconds: 20 }), 0);
    expect(waking.waitMs).toBe(20_000);
  });

  it('ignores results from an older transition', () => {
    const s = started();
    const stale = gateReducer(s, {
      type: 'PROBE_RESULT',
      seq: s.seq - 1,
      outcome: http(200),
      now: 1,
      random: 0.5,
    });
    expect(stale).toBe(s);
  });

  it('fails after 120 s of waiting, keeps diagnostics, and Retry starts a new cycle', () => {
    let s = started();
    let now = 0;
    while (s.status !== 'FAILED') {
      s = probe(s, { kind: 'network' }, now);
      if (s.status === 'WAKING') {
        now += s.waitMs ?? 0;
        s = elapse(s, now);
      }
    }
    expect(s.totalWaitMs).toBeLessThanOrEqual(AWAKENING.maxWaitMs);
    expect(s.failedElapsedMs).toBe(AWAKENING.maxWaitMs);
    expect(s.attempts).toBeGreaterThan(10);
    expect(describeGateError(s.lastError)).toBe('network error (no response)');

    const retried = gateReducer(s, { type: 'RETRY', now: now + 5 });
    expect(retried).toMatchObject({
      status: 'CHECKING',
      cycleStartedAtMs: now + 5,
      attempts: 0,
      totalWaitMs: 0,
      lastError: null,
    });
  });

  it('counts unexpected statuses for the diagnostics', () => {
    const s = probe(started(), http(500), 10);
    expect(s.status).toBe('WAKING');
    expect(s.unexpectedCount).toBe(1);
    expect(describeGateError(s.lastError)).toBe('unexpected response (HTTP 500)');
  });

  it('shows CAPACITY on Session creation 429 or 503 CAPACITY and retries after the wait', () => {
    const limited = session(toSessionInit(), http(429, { retryAfterSeconds: 30 }), 200, 0);
    expect(limited.status).toBe('CAPACITY');
    expect(limited.waitMs).toBe(30_000);
    expect(elapse(limited, 30_200).status).toBe('SESSION_INIT');

    const full = session(toSessionInit(), http(503, { code: 'CAPACITY' }), 200, 0);
    expect(full.status).toBe('CAPACITY');
    expect(full.waitMs).toBe(AWAKENING.capacityDefaultRetryAfterMs);
  });

  it('treats Session creation 502, 503 NOT_READY and network errors as waking', () => {
    for (const outcome of [
      http(502),
      http(503, { code: 'NOT_READY' }),
      { kind: 'network' } as const,
    ]) {
      expect(session(toSessionInit(), outcome, 200).status).toBe('WAKING');
    }
  });

  it('returns to WAKING from ACTIVE on connection loss only', () => {
    const active = session(toSessionInit(), { kind: 'ok' }, 200);
    const lost = gateReducer(active, {
      type: 'CONNECTION_LOST',
      outcome: http(504),
      now: 5000,
      random: 0.5,
    });
    expect(lost.status).toBe('WAKING');
    expect(lost.cycleStartedAtMs).toBe(5000);
    const notLost = gateReducer(active, {
      type: 'CONNECTION_LOST',
      outcome: http(503, { code: 'CAPACITY' }),
      now: 5000,
      random: 0.5,
    });
    expect(notLost).toBe(active);
  });

  it('starts a new Session with a new token after SESSION_EXPIRED', () => {
    const active = session(toSessionInit(), { kind: 'ok' }, 200);
    const expired = gateReducer(active, { type: 'SESSION_EXPIRED' });
    expect(expired).toMatchObject({ status: 'SESSION_INIT', replaceToken: true });
    expect(session(expired, { kind: 'ok' }, 300).replaceToken).toBe(false);
  });
});

describe('outcomeFromError', () => {
  const err = (details: Partial<ConstructorParameters<typeof ApiError>[0]>) =>
    new ApiError({ kind: 'http', method: 'GET', path: '/health/ready', ...details });

  it('maps API client errors', () => {
    expect(outcomeFromError(err({ status: 429, retryAfterSeconds: 4 }))).toEqual({
      kind: 'http',
      status: 429,
      retryAfterSeconds: 4,
    });
    expect(outcomeFromError(err({ kind: 'network' }), false)).toEqual({
      kind: 'network',
      offline: true,
    });
    expect(outcomeFromError(err({ kind: 'timeout' }))).toEqual({ kind: 'timeout' });
    expect(outcomeFromError(err({ kind: 'invalid_response', status: 200 }))).toEqual({
      kind: 'invalid_response',
      status: 200,
    });
    expect(outcomeFromError(new Error('boom'))).toEqual({ kind: 'client' });
  });
});
