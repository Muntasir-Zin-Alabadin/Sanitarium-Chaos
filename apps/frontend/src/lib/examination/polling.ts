import {
  FRONTEND_TIMINGS,
  type ErrorCode,
  type ExaminationStatus,
  type ExaminationView,
} from '@sanitarium/contracts';
import { isApiError } from '@/lib/api/api-error';

// Polling controller for a RUNNING Examination (Req 7.11, 29.7 to 29.9, design 4.3.2).
// `pollReducer` is pure: the clock arrives inside the events. `runPolling` is the driver;
// its clock, sleep and fetch are injected, so tests drive it with a fake clock. Polling
// starts only from an observed RUNNING status and never after a terminal one. No SSE,
// WebSockets or other streaming transport is used (Req 29.10).

export const POLLING = {
  /** Interval between status checks while the Examination is RUNNING. */
  intervalMs: FRONTEND_TIMINGS.pollingIntervalMs,
  /** No status check is sent later than this after polling started. */
  maxMs: FRONTEND_TIMINGS.pollingMaxMs,
  /** Growth of the delay per slowed response in a row: interval x 2^step. */
  backoffFactor: 2,
  /** Cap of the grown delay (a longer Retry-After still wins). */
  maxBackoffMs: 30_000,
} as const;

/** What one status check returned, reduced to what the controller needs. */
export type PollResponse =
  | { kind: 'status'; status: ExaminationStatus }
  | { kind: 'http'; status: number; retryAfterSeconds?: number; code?: ErrorCode }
  | { kind: 'network' }
  | { kind: 'timeout' }
  | { kind: 'invalid_response' };

/** Why the last response slowed the checks: 429/503, or a lost connection or 5xx. */
export type PollSlowdown = 'capacity' | 'connection';

export type PollStopReason =
  /** A terminal status was observed (or the start status was already terminal). */
  | 'TERMINAL'
  /** The next check would fall after the maximum polling duration. */
  | 'MAX_DURATION'
  /** 401: the Session is gone; the Awakening gate takes over. */
  | 'SESSION_EXPIRED'
  /** 404: the Examination no longer exists for this Session. */
  | 'NOT_FOUND'
  /** Any other client error or an unreadable response. */
  | 'FAILED';

export interface PollState {
  phase: 'WAITING' | 'IN_FLIGHT' | 'STOPPED';
  startedAtMs: number;
  /** When the next status check is due; null unless WAITING. */
  nextPollAtMs: number | null;
  /** Delay that produced `nextPollAtMs`; null unless WAITING. */
  delayMs: number | null;
  /** Slowed responses in a row (exponent of the backoff). */
  backoffStep: number;
  slowdown: PollSlowdown | null;
  /** Status checks sent. */
  polls: number;
  stopReason: PollStopReason | null;
  /** Last Examination status observed. */
  lastStatus: ExaminationStatus;
}

export type PollEvent =
  /** The driver's timer fired; sends a check if one is due and allowed. */
  { type: 'DUE'; now: number } | { type: 'RESPONSE'; now: number; response: PollResponse };

/** Delay after `step` slowed responses in a row (step >= 1): 3 s, 6 s, 12 s, 24 s, 30 s... */
export function slowdownDelayMs(step: number, retryAfterSeconds?: number): number {
  const grown = Math.min(POLLING.maxBackoffMs, POLLING.intervalMs * POLLING.backoffFactor ** step);
  const retryAfter =
    retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? retryAfterSeconds * 1000
      : 0;
  return Math.max(grown, retryAfter);
}

/**
 * Starts the controller from an observed status. Only RUNNING schedules a check (first
 * one after one interval, since the status was just read); any other status stops at
 * once, so a terminal response never leads to a poll (Req 29.8).
 */
export function startPolling(status: ExaminationStatus, now: number): PollState {
  const base: PollState = {
    phase: 'STOPPED',
    startedAtMs: now,
    nextPollAtMs: null,
    delayMs: null,
    backoffStep: 0,
    slowdown: null,
    polls: 0,
    stopReason: 'TERMINAL',
    lastStatus: status,
  };
  if (status !== 'RUNNING') return base;
  return {
    ...base,
    phase: 'WAITING',
    stopReason: null,
    nextPollAtMs: now + POLLING.intervalMs,
    delayMs: POLLING.intervalMs,
  };
}

function stop(state: PollState, reason: PollStopReason): PollState {
  return { ...state, phase: 'STOPPED', nextPollAtMs: null, delayMs: null, stopReason: reason };
}

function schedule(
  state: PollState,
  now: number,
  delayMs: number,
  backoffStep: number,
  slowdown: PollSlowdown | null,
): PollState {
  const next = { ...state, backoffStep, slowdown };
  if (now + delayMs - state.startedAtMs > POLLING.maxMs) return stop(next, 'MAX_DURATION');
  return { ...next, phase: 'WAITING', nextPollAtMs: now + delayMs, delayMs };
}

function slowed(
  state: PollState,
  now: number,
  slowdown: PollSlowdown,
  retryAfterSeconds?: number,
): PollState {
  const step = state.backoffStep + 1;
  return schedule(state, now, slowdownDelayMs(step, retryAfterSeconds), step, slowdown);
}

export function pollReducer(state: PollState, event: PollEvent): PollState {
  switch (event.type) {
    case 'DUE': {
      if (state.phase !== 'WAITING' || state.nextPollAtMs === null) return state;
      if (event.now < state.nextPollAtMs) return state;
      if (event.now - state.startedAtMs > POLLING.maxMs) return stop(state, 'MAX_DURATION');
      return { ...state, phase: 'IN_FLIGHT', polls: state.polls + 1 };
    }
    case 'RESPONSE': {
      if (state.phase !== 'IN_FLIGHT') return state;
      const { response, now } = event;
      switch (response.kind) {
        case 'status':
          if (response.status !== 'RUNNING') {
            return stop({ ...state, lastStatus: response.status }, 'TERMINAL');
          }
          return schedule({ ...state, lastStatus: 'RUNNING' }, now, POLLING.intervalMs, 0, null);
        case 'http':
          if (response.status === 429 || response.status === 503) {
            return slowed(state, now, 'capacity', response.retryAfterSeconds);
          }
          if (response.status === 401) return stop(state, 'SESSION_EXPIRED');
          if (response.status === 404) return stop(state, 'NOT_FOUND');
          if (response.status >= 500) {
            return slowed(state, now, 'connection', response.retryAfterSeconds);
          }
          return stop(state, 'FAILED');
        case 'network':
        case 'timeout':
          return slowed(state, now, 'connection');
        case 'invalid_response':
          return stop(state, 'FAILED');
      }
    }
  }
}

/** Maps anything the API client threw to a PollResponse. */
export function pollResponseFromError(error: unknown): PollResponse {
  if (!isApiError(error)) return { kind: 'invalid_response' };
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
      return { kind: 'network' };
    case 'timeout':
      return { kind: 'timeout' };
    case 'invalid_response':
      return { kind: 'invalid_response' };
    case 'no_session_token':
      return { kind: 'http', status: 401 };
  }
}

export interface PollingDeps {
  now(): number;
  sleep(ms: number): Promise<void>;
  /** `GET /examinations/:id`; throws the API client's errors. */
  getExamination(examinationId: string): Promise<ExaminationView>;
  /** Checked before every status check; true ends the loop without another request. */
  cancelled?(): boolean;
}

export interface PollUpdate {
  state: PollState;
  /** The view returned by the last status check, if it succeeded. */
  view?: ExaminationView;
  /** The error of the last status check, if it failed. */
  error?: unknown;
}

/**
 * Drives the controller: sleeps until the next check is due, sends it, feeds the result
 * back, until the controller stops. `onUpdate` sees the initial state and every change.
 */
export async function runPolling(
  examinationId: string,
  status: ExaminationStatus,
  deps: PollingDeps,
  onUpdate: (update: PollUpdate) => void = () => undefined,
): Promise<PollState> {
  let state = startPolling(status, deps.now());
  onUpdate({ state });
  while (state.phase === 'WAITING' && state.nextPollAtMs !== null) {
    const wait = state.nextPollAtMs - deps.now();
    if (wait > 0) await deps.sleep(wait);
    if (deps.cancelled?.() === true) return state;
    const due = pollReducer(state, { type: 'DUE', now: deps.now() });
    if (due === state) continue;
    state = due;
    if (state.phase !== 'IN_FLIGHT') {
      onUpdate({ state });
      break;
    }
    let update: PollUpdate;
    try {
      const view = await deps.getExamination(examinationId);
      state = pollReducer(state, {
        type: 'RESPONSE',
        now: deps.now(),
        response: { kind: 'status', status: view.status },
      });
      update = { state, view };
    } catch (error) {
      state = pollReducer(state, {
        type: 'RESPONSE',
        now: deps.now(),
        response: pollResponseFromError(error),
      });
      update = { state, error };
    }
    if (deps.cancelled?.() === true) return state;
    onUpdate(update);
  }
  return state;
}
