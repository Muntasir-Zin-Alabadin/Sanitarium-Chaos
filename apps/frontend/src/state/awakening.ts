import { FRONTEND_TIMINGS, type ErrorCode } from '@sanitarium/contracts';
import { isApiError } from '@/lib/api/api-error';

// Awakening state machine (design 3.10, Req 21, steering ui-ux.md "Awakening screen").
// The reducer is pure: the clock (`now`) and the jitter source (`random`, in [0, 1))
// arrive inside the events, so tests drive it with injected values. Components only
// run the side effects (probe, timers, POST /sessions) and dispatch the results.

export const AWAKENING = {
  /** First backoff delay before jitter. */
  initialDelayMs: 1000,
  /** Backoff growth per waking outcome: delay n is 1 s x 1.6^n. */
  factor: 1.6,
  /** Backoff cap (also the delay while the browser is offline). */
  maxDelayMs: 8000,
  /** Plus or minus 20 % jitter on the backoff delay. */
  jitter: 0.2,
  /** Maximum total wait of one Awakening cycle before FAILED. */
  maxWaitMs: FRONTEND_TIMINGS.awakeningMaxWaitMs,
  /** Capacity wait when the rejection carries no Retry-After (design 11: 30 s). */
  capacityDefaultRetryAfterMs: 30_000,
  /** Cap of the grown capacity wait (a longer Retry-After is still honored). */
  capacityMaxDelayMs: 120_000,
} as const;

/** Awakening gate states (design 3.10). */
export type GateStatus =
  'CHECKING' | 'WAKING' | 'FAILED' | 'READY' | 'SESSION_INIT' | 'CAPACITY' | 'ACTIVE';

/**
 * A failed call, reduced to what the gate needs. A successful readiness probe is
 * `{ kind: 'http', status: 200 }`.
 */
export type CallOutcome =
  | { kind: 'http'; status: number; retryAfterSeconds?: number; code?: ErrorCode }
  | { kind: 'network'; offline?: boolean }
  | { kind: 'timeout' }
  /** A response whose body failed its contracts schema. */
  | { kind: 'invalid_response'; status: number }
  /** The request was not sent (for example no Session_Token). */
  | { kind: 'client' };

/** Error categories shown in the diagnostics. */
export type GateErrorCategory =
  | 'network'
  | 'offline'
  | 'timeout'
  | 'http_429'
  | 'http_502'
  | 'http_503'
  | 'http_504'
  | 'unexpected'
  | 'capacity';

export interface GateError {
  category: GateErrorCategory;
  status?: number;
}

export type ProbeClassification =
  { ready: true } | { ready: false; error: GateError; retryAfterMs?: number };

export interface GateState {
  status: GateStatus;
  /** Increments on every transition; async results carry the value they started with. */
  seq: number;
  /** Clock value when the current Awakening cycle started; null when no cycle runs. */
  cycleStartedAtMs: number | null;
  /** Probes and Session requests answered in this cycle. */
  attempts: number;
  /** Number of waking outcomes in this cycle (the n of 1 s x 1.6^n). */
  backoffStep: number;
  /** Last backoff delay; delays never decrease within a cycle. 0 before the first. */
  lastBackoffMs: number;
  /** Scheduled wait while WAKING or CAPACITY, otherwise null. */
  waitMs: number | null;
  /** Sum of the waits scheduled in this cycle. Never above AWAKENING.maxWaitMs. */
  totalWaitMs: number;
  /** The scheduled wait ends at the maximum total wait, so FAILED follows it. */
  failAfterWait: boolean;
  lastError: GateError | null;
  unexpectedCount: number;
  /** Elapsed cycle time when the machine reached FAILED. */
  failedElapsedMs: number | null;
  /** Capacity rejections in a row (exponent of the capacity backoff). */
  capacityStep: number;
  /** SESSION_INIT must use a new Session_Token (after SESSION_EXPIRED, Req 2.7). */
  replaceToken: boolean;
}

export type GateEvent =
  /** Page load: starts the first cycle. No effect once a cycle runs. */
  | { type: 'START'; now: number }
  | { type: 'PROBE_RESULT'; seq: number; outcome: CallOutcome; now: number; random: number }
  | { type: 'WAIT_ELAPSED'; seq: number; now: number }
  /** User pressed Retry on the FAILED screen. */
  | { type: 'RETRY'; now: number }
  /** READY: open the gate and start Session initialization. */
  | { type: 'OPEN'; seq: number }
  | {
      type: 'SESSION_RESULT';
      seq: number;
      outcome: { kind: 'ok' } | CallOutcome;
      now: number;
      random: number;
    }
  /** A later API call while ACTIVE hit a network error, timeout, 502, 503 or 504. */
  | { type: 'CONNECTION_LOST'; outcome: CallOutcome; now: number; random: number }
  /** A later API call while ACTIVE returned 401 SESSION_EXPIRED. */
  | { type: 'SESSION_EXPIRED' };

export function initialGateState(): GateState {
  return {
    status: 'CHECKING',
    seq: 0,
    cycleStartedAtMs: null,
    attempts: 0,
    backoffStep: 0,
    lastBackoffMs: 0,
    waitMs: null,
    totalWaitMs: 0,
    failAfterWait: false,
    lastError: null,
    unexpectedCount: 0,
    failedElapsedMs: null,
    capacityStep: 0,
    replaceToken: false,
  };
}

const WAKING_HTTP: Readonly<Record<number, GateErrorCategory>> = {
  429: 'http_429',
  502: 'http_502',
  503: 'http_503',
  504: 'http_504',
};

function retryAfterMs(seconds: number | undefined): number | undefined {
  return seconds === undefined || !Number.isFinite(seconds) || seconds < 0
    ? undefined
    : seconds * 1000;
}

/**
 * Readiness probe classification (design 3.10): HTTP 200 opens the gate; network errors,
 * timeouts, 429, 502, 503 and 504 mean waking; anything else is waking but "unexpected".
 * Retry-After is carried for 429 only.
 */
export function classifyProbe(outcome: CallOutcome): ProbeClassification {
  switch (outcome.kind) {
    case 'http': {
      if (outcome.status === 200) return { ready: true };
      const category = WAKING_HTTP[outcome.status];
      if (category === undefined) {
        return { ready: false, error: { category: 'unexpected', status: outcome.status } };
      }
      const wait = outcome.status === 429 ? retryAfterMs(outcome.retryAfterSeconds) : undefined;
      return {
        ready: false,
        error: { category, status: outcome.status },
        ...(wait === undefined ? {} : { retryAfterMs: wait }),
      };
    }
    case 'network':
      return { ready: false, error: { category: outcome.offline ? 'offline' : 'network' } };
    case 'timeout':
      return { ready: false, error: { category: 'timeout' } };
    case 'invalid_response':
      return { ready: false, error: { category: 'unexpected', status: outcome.status } };
    case 'client':
      return { ready: false, error: { category: 'unexpected' } };
  }
}

/** True for a Session creation rejection that means capacity (Req 21.13): 429, or 503 CAPACITY. */
export function isCapacityRejection(outcome: CallOutcome): boolean {
  return (
    outcome.kind === 'http' &&
    (outcome.status === 429 || (outcome.status === 503 && outcome.code === 'CAPACITY'))
  );
}

/** True when a failure while ACTIVE means the Backend went away (design 3.10). */
export function isConnectionLoss(outcome: CallOutcome): boolean {
  if (outcome.kind === 'network' || outcome.kind === 'timeout') return true;
  return (
    outcome.kind === 'http' &&
    (outcome.status === 502 ||
      outcome.status === 504 ||
      (outcome.status === 503 && outcome.code !== 'CAPACITY'))
  );
}

const clampUnit = (random: number) =>
  Number.isFinite(random) ? Math.min(1, Math.max(0, random)) : 0.5;

/**
 * Backoff delay number `step`: 1 s x 1.6^step capped at 8 s, with plus or minus 20 %
 * jitter, and never below the previous delay of the cycle (so delays are non-decreasing
 * up to the cap). While offline the delay is the cap.
 */
export function nextBackoffMs(
  step: number,
  previousMs: number,
  random: number,
  offline = false,
): number {
  const { initialDelayMs, factor, maxDelayMs, jitter } = AWAKENING;
  if (offline) return Math.max(previousMs, maxDelayMs);
  const nominal = Math.min(maxDelayMs, initialDelayMs * factor ** step);
  const jittered = Math.min(
    maxDelayMs,
    Math.round(nominal * (1 - jitter + 2 * jitter * clampUnit(random))),
  );
  return Math.max(previousMs, jittered);
}

/**
 * Capacity wait number `step` (Req 21.13): Retry-After (default 30 s) grown by 1.6^step,
 * capped at 120 s, plus up to 20 % upward jitter. Never shorter than Retry-After or 1 s.
 */
export function capacityDelayMs(
  step: number,
  retryAfter: number | undefined,
  random: number,
): number {
  // A Retry-After of 0 must not become a tight loop: wait at least the initial delay.
  const base = Math.max(
    AWAKENING.initialDelayMs,
    retryAfter ?? AWAKENING.capacityDefaultRetryAfterMs,
  );
  const cap = Math.max(AWAKENING.capacityMaxDelayMs, base);
  const grown = Math.min(cap, base * AWAKENING.factor ** step);
  const jittered = Math.min(cap, Math.round(grown * (1 + AWAKENING.jitter * clampUnit(random))));
  return Math.max(base, jittered);
}

/** Starts a fresh cycle at `now`. */
function freshCycle(state: GateState, now: number): GateState {
  return {
    ...state,
    cycleStartedAtMs: now,
    attempts: 0,
    backoffStep: 0,
    lastBackoffMs: 0,
    waitMs: null,
    totalWaitMs: 0,
    failAfterWait: false,
    failedElapsedMs: null,
  };
}

function clearedCycle(state: GateState): GateState {
  return { ...freshCycle(state, 0), cycleStartedAtMs: null };
}

/** A waking outcome: schedule the next probe, or fail when the total wait is used up. */
function toWaking(
  state: GateState,
  error: GateError,
  retryAfter: number | undefined,
  now: number,
  random: number,
): GateState {
  const start = state.cycleStartedAtMs ?? now;
  const elapsed = Math.max(0, now - start);
  const base: GateState = {
    ...state,
    seq: state.seq + 1,
    cycleStartedAtMs: start,
    lastError: error,
    unexpectedCount: state.unexpectedCount + (error.category === 'unexpected' ? 1 : 0),
  };
  const used = Math.max(elapsed, state.totalWaitMs);
  if (used >= AWAKENING.maxWaitMs) {
    return {
      ...base,
      status: 'FAILED',
      waitMs: null,
      failAfterWait: false,
      failedElapsedMs: elapsed,
    };
  }
  const backoff = nextBackoffMs(
    state.backoffStep,
    state.lastBackoffMs,
    random,
    error.category === 'offline',
  );
  const desired = Math.max(backoff, retryAfter ?? 0);
  const remaining = AWAKENING.maxWaitMs - used;
  const wait = Math.min(desired, remaining);
  return {
    ...base,
    status: 'WAKING',
    backoffStep: state.backoffStep + 1,
    lastBackoffMs: backoff,
    waitMs: wait,
    totalWaitMs: state.totalWaitMs + wait,
    failAfterWait: desired >= remaining,
  };
}

export function gateReducer(state: GateState, event: GateEvent): GateState {
  switch (event.type) {
    case 'START':
      if (state.cycleStartedAtMs !== null || state.status !== 'CHECKING') return state;
      return { ...freshCycle(state, event.now), seq: state.seq + 1 };

    case 'PROBE_RESULT': {
      if (state.status !== 'CHECKING' || event.seq !== state.seq) return state;
      const counted = { ...state, attempts: state.attempts + 1 };
      const result = classifyProbe(event.outcome);
      if (result.ready) {
        return { ...counted, status: 'READY', seq: state.seq + 1, waitMs: null };
      }
      return toWaking(counted, result.error, result.retryAfterMs, event.now, event.random);
    }

    case 'WAIT_ELAPSED': {
      if (event.seq !== state.seq) return state;
      if (state.status === 'CAPACITY') {
        return { ...state, status: 'SESSION_INIT', seq: state.seq + 1, waitMs: null };
      }
      if (state.status !== 'WAKING') return state;
      const start = state.cycleStartedAtMs ?? event.now;
      const elapsed = Math.max(0, event.now - start);
      if (state.failAfterWait || elapsed >= AWAKENING.maxWaitMs) {
        return {
          ...state,
          status: 'FAILED',
          seq: state.seq + 1,
          waitMs: null,
          failedElapsedMs: Math.max(elapsed, state.totalWaitMs),
        };
      }
      return { ...state, status: 'CHECKING', seq: state.seq + 1, waitMs: null };
    }

    case 'RETRY':
      if (state.status !== 'FAILED') return state;
      return {
        ...freshCycle(state, event.now),
        status: 'CHECKING',
        seq: state.seq + 1,
        lastError: null,
        unexpectedCount: 0,
      };

    case 'OPEN':
      if (state.status !== 'READY' || event.seq !== state.seq) return state;
      return { ...state, status: 'SESSION_INIT', seq: state.seq + 1 };

    case 'SESSION_RESULT': {
      if (state.status !== 'SESSION_INIT' || event.seq !== state.seq) return state;
      const counted = { ...state, attempts: state.attempts + 1 };
      const { outcome } = event;
      if (outcome.kind === 'ok') {
        return {
          ...clearedCycle(counted),
          status: 'ACTIVE',
          seq: state.seq + 1,
          lastError: null,
          unexpectedCount: 0,
          capacityStep: 0,
          replaceToken: false,
        };
      }
      if (isCapacityRejection(outcome)) {
        const retryAfter =
          outcome.kind === 'http' ? retryAfterMs(outcome.retryAfterSeconds) : undefined;
        return {
          ...clearedCycle(counted),
          status: 'CAPACITY',
          seq: state.seq + 1,
          waitMs: capacityDelayMs(state.capacityStep, retryAfter, event.random),
          capacityStep: state.capacityStep + 1,
          lastError: {
            category: 'capacity',
            ...(outcome.kind === 'http' ? { status: outcome.status } : {}),
          },
        };
      }
      const result = classifyProbe(outcome);
      // A Session request answered 2xx but unparsable lands here as "unexpected".
      const error: GateError = result.ready
        ? { category: 'unexpected', status: 200 }
        : result.error;
      return toWaking(
        counted,
        error,
        result.ready ? undefined : result.retryAfterMs,
        event.now,
        event.random,
      );
    }

    case 'CONNECTION_LOST': {
      if (state.status !== 'ACTIVE' || !isConnectionLoss(event.outcome)) return state;
      const result = classifyProbe(event.outcome);
      if (result.ready) return state;
      return toWaking(clearedCycle(state), result.error, undefined, event.now, event.random);
    }

    case 'SESSION_EXPIRED':
      if (state.status !== 'ACTIVE') return state;
      return { ...state, status: 'SESSION_INIT', seq: state.seq + 1, replaceToken: true };
  }
}

/** Maps anything thrown by the API client to a CallOutcome. */
export function outcomeFromError(error: unknown, online = true): CallOutcome {
  if (!isApiError(error)) return { kind: 'client' };
  switch (error.kind) {
    case 'http':
      return {
        kind: 'http',
        status: error.status ?? 0,
        ...(error.retryAfterSeconds === undefined
          ? {}
          : { retryAfterSeconds: error.retryAfterSeconds }),
        ...(error.code === undefined ? {} : { code: error.code }),
      };
    case 'network':
      return { kind: 'network', offline: !online };
    case 'timeout':
      return { kind: 'timeout' };
    case 'invalid_response':
      return { kind: 'invalid_response', status: error.status ?? 0 };
    case 'no_session_token':
      return { kind: 'client' };
  }
}

const CATEGORY_TEXT: Readonly<Record<GateErrorCategory, string>> = {
  network: 'network error (no response)',
  offline: 'browser offline',
  timeout: 'probe timed out',
  http_429: 'HTTP 429 (rate limited)',
  http_502: 'HTTP 502 (bad gateway)',
  http_503: 'HTTP 503 (service unavailable)',
  http_504: 'HTTP 504 (gateway timeout)',
  unexpected: 'unexpected response',
  capacity: 'facility at capacity',
};

/** Diagnostic text of an error category, with the status for unexpected responses. */
export function describeGateError(error: GateError | null): string {
  if (error === null) return 'none';
  const text = CATEGORY_TEXT[error.category];
  return error.category === 'unexpected' && error.status !== undefined && error.status > 0
    ? `${text} (HTTP ${error.status})`
    : text;
}

/** Text for the single polite live region (ui-ux.md: one region for state changes). */
export function liveMessageFor(status: GateStatus): string {
  switch (status) {
    case 'CHECKING':
      return 'Checking facility telemetry';
    case 'WAKING':
      return 'Facility systems are waking';
    case 'FAILED':
      return 'Facility systems did not respond. Retry is available.';
    case 'READY':
      return 'Facility telemetry online';
    case 'SESSION_INIT':
      return 'Opening your facility session';
    case 'CAPACITY':
      return 'The facility is at capacity. Admission retries automatically.';
    case 'ACTIVE':
      return 'Facility session active';
  }
}

/** The three rotating Awakening messages (Req 21.3), in display order. */
export const AWAKENING_MESSAGES = [
  'Establishing secure facility connection',
  'Calibrating patient telemetry',
  'Connecting diagnostic systems',
] as const;

export const AWAKENING_TITLE = 'Awakening Facility Telemetry Systems...';

/** Rotation period of the messages: one change every 4 s, far below 1 Hz. */
export const AWAKENING_MESSAGE_INTERVAL_MS = 4000;
