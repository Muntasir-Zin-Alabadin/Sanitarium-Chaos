import {
  FRONTEND_TIMINGS,
  type ExaminationStatus,
  type ExaminationView,
} from '@sanitarium/contracts';
import { isApiError } from '@/lib/api/api-error';
import type { ApiClient } from '@/lib/api/client';
import { examinationResults } from '@/lib/decay/darkening';
import { limitNoticeFromError, limitNoticeText, pollNoticeText } from '@/lib/examination/notices';
import { POLLING, runPolling, slowdownDelayMs, type PollUpdate } from '@/lib/examination/polling';
import { examinationAnnouncement } from '@/lib/examination/view-model';
import { reportApiFailure } from './gate-actions';
import { EMPTY_EXAMINATION_ENTRY, type AppStore, type ExaminationEntry } from './store';

// Examination flow actions (design 4.3.1, 4.3.2, 3.12). `POST /examinations` is one
// synchronous request with a 105 s timeout. A timeout or dropped connection re-sends the
// same clientRequestId (Req 7.11); the Backend answers 200 (terminal) or 202 (RUNNING) and
// never starts a second Examination (Req 7.13). A RUNNING view starts the polling
// controller (lib/examination/polling.ts), which stops at a terminal status or after
// 150 s and slows down on 429/503 (Req 29.7 to 29.9).

export type ExaminationClient = Pick<
  ApiClient,
  'startExamination' | 'continueExamination' | 'getExamination' | 'admitPatient'
>;

export interface ActionDeps {
  /** New clientRequestId (a UUID); also identifies polling loops. */
  newId: () => string;
  now: () => number;
  random: () => number;
  online: () => boolean;
  /** Waits `ms` (re-send and polling delays). */
  sleep: (ms: number) => Promise<void>;
}

/** Re-sends of a lost Examination request stop this long after the first loss. */
export const RESEND_WINDOW_MS = FRONTEND_TIMINGS.pollingMaxMs;

/** Delay before re-send number `attempt` (1-based): 1.5 s, 3 s, 6 s, 12 s, 24 s, 30 s... */
export function resendDelayMs(attempt: number): number {
  return attempt <= 1 ? POLLING.intervalMs : slowdownDelayMs(attempt - 1);
}

/**
 * The request may have reached the Backend but its answer was lost: a timeout, a dropped
 * connection, or a proxy 502/504. Re-sending the same clientRequestId is safe for these.
 */
export function isLostRequest(error: unknown): boolean {
  if (!isApiError(error)) return false;
  if (error.kind === 'timeout' || error.kind === 'network') return true;
  return error.kind === 'http' && (error.status === 502 || error.status === 504);
}

/** Plain text for a failed Examination call the gate did not take over. */
export function examinationErrorText(error: unknown): string {
  if (!isApiError(error)) return 'The Examination request failed.';
  if (isLostRequest(error)) {
    return 'No answer from the facility. The same Examination request is sent again once it answers.';
  }
  if (error.kind === 'http') {
    const wait =
      error.retryAfterSeconds === undefined ? '' : ` Try again in ${error.retryAfterSeconds} s.`;
    switch (error.code) {
      case 'EXAMINATION_IN_PROGRESS':
        return 'An Examination is already running for this patient.';
      case 'NOT_BASELINE_FAILED':
        return 'This Examination cannot be continued.';
      case 'CAPACITY':
        return `The facility is at capacity.${wait || ' Try again shortly.'}`;
      case 'RATE_LIMITED':
        return `The execution quota for this session is used up.${wait}`;
      default:
        break;
    }
  }
  return 'The Examination request failed.';
}

function entryOf(store: AppStore, patientId: string): ExaminationEntry {
  return store.getState().examination.byPatient[patientId] ?? EMPTY_EXAMINATION_ENTRY;
}

function pollActive(entry: ExaminationEntry): boolean {
  return entry.poll !== null && entry.poll.state.phase !== 'STOPPED';
}

/** A request, re-send or status check is under way, or a rejection's retry time is ahead. */
export function examinationBusy(entry: ExaminationEntry, now: number): boolean {
  if (entry.pending || entry.resend !== null || pollActive(entry)) return true;
  return entry.limit !== null && entry.limit.retryAtMs > now;
}

function fail(store: AppStore, patientId: string, error: unknown, deps: ActionDeps) {
  const lost = isLostRequest(error);
  const state = store.getState();
  if (reportApiFailure(store, error, deps)) {
    state.updateExamination(patientId, (entry) => ({
      ...entry,
      pending: false,
      resend: null,
      error: lost
        ? 'The facility connection was lost. The same Examination request is sent again when it answers.'
        : 'The facility connection was lost.',
      recover: lost && entry.clientRequestId !== null,
    }));
    return;
  }
  const limit = limitNoticeFromError(error, deps.now());
  if (limit !== null) {
    state.updateExamination(patientId, (entry) => ({
      ...entry,
      pending: false,
      resend: null,
      error: null,
      limit,
    }));
    const text = limitNoticeText(limit);
    state.announce(`${text.title}. ${text.lines.join(' ')}`);
    return;
  }
  const text = examinationErrorText(error);
  state.setExaminationError(patientId, text);
  state.announce(text);
}

function announcePollUpdate(
  store: AppStore,
  update: PollUpdate,
  previous: PollUpdate['state'] | null,
  deps: ActionDeps,
) {
  const state = store.getState();
  const { state: poll } = update;
  if (poll.phase === 'STOPPED') {
    switch (poll.stopReason) {
      case 'TERMINAL':
        if (update.view !== undefined) state.announce(examinationAnnouncement(update.view));
        return;
      case 'SESSION_EXPIRED':
        reportApiFailure(store, update.error, deps);
        return;
      case 'MAX_DURATION':
        // Still no answer after 150 s: let the gate check whether the facility is awake.
        if (poll.slowdown === 'connection' && reportApiFailure(store, update.error, deps)) return;
        break;
      default:
        break;
    }
    const text = pollNoticeText(poll);
    if (text !== null) state.announce(`${text.title}. ${text.lines.join(' ')}`);
    return;
  }
  if (poll.slowdown !== null && poll.slowdown !== previous?.slowdown) {
    const text = pollNoticeText(poll);
    if (text !== null) state.announce(`${text.title}. ${text.lines.join(' ')}`);
  }
}

/**
 * Polls `GET /examinations/:id` while the observed status is RUNNING (Req 29.7). Only one
 * loop runs per Patient: a newer loop or a new request makes an older one stop.
 */
export async function pollExamination(
  store: AppStore,
  client: Pick<ApiClient, 'getExamination'>,
  patientId: string,
  examinationId: string,
  status: ExaminationStatus,
  deps: ActionDeps,
): Promise<void> {
  const current = entryOf(store, patientId);
  if (pollActive(current) && current.poll?.examinationId === examinationId) return;
  const runId = deps.newId();
  const isCurrent = () => entryOf(store, patientId).poll?.runId === runId;
  let previous: PollUpdate['state'] | null = null;
  await runPolling(
    examinationId,
    status,
    {
      now: deps.now,
      sleep: deps.sleep,
      getExamination: (id) => client.getExamination(id),
      cancelled: () => !isCurrent(),
    },
    (update) => {
      const state = store.getState();
      if (previous !== null && !isCurrent()) return;
      state.updateExamination(patientId, (entry) => ({
        ...entry,
        poll: { examinationId, runId, state: update.state },
      }));
      if (update.view !== undefined && update.view.id === examinationId) {
        state.observeFlatlines(patientId, examinationResults(update.view));
        state.setExaminationView(patientId, update.view);
      }
      announcePollUpdate(store, update, previous, deps);
      previous = update.state;
    },
  );
}

async function receive(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  view: ExaminationView,
  deps: ActionDeps,
): Promise<void> {
  const state = store.getState();
  // Observe before storing the view, so the Room sees the token with its new stage.
  state.observeFlatlines(patientId, examinationResults(view));
  state.setExaminationView(patientId, view);
  state.announce(examinationAnnouncement(view));
  // A terminal response never leads to a status check (Req 29.8).
  if (view.status === 'RUNNING') {
    await pollExamination(store, client, patientId, view.id, view.status, deps);
  }
}

/**
 * Sends `POST /examinations` and re-sends the same clientRequestId while the answer is
 * lost (Req 7.11), with growing delays and for at most RESEND_WINDOW_MS after the first
 * loss, so a sleeping or restarting Backend never sees a tight loop.
 */
async function sendExamination(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  clientRequestId: string,
  deps: ActionDeps,
  announcement: string,
): Promise<void> {
  store.getState().setExaminationPending(patientId, clientRequestId);
  store.getState().announce(announcement);
  let firstLossAt: number | null = null;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { data } = await client.startExamination({ patientId, clientRequestId });
      await receive(store, client, patientId, data, deps);
      return;
    } catch (error) {
      if (isLostRequest(error)) {
        const now = deps.now();
        firstLossAt ??= now;
        const delayMs = resendDelayMs(attempt);
        if (now + delayMs - firstLossAt <= RESEND_WINDOW_MS) {
          store.getState().updateExamination(patientId, (entry) => ({
            ...entry,
            resend: { attempt, delayMs },
          }));
          if (attempt === 1) {
            store
              .getState()
              .announce('Connection lost. The same Examination request is sent again.');
          }
          await deps.sleep(delayMs);
          continue;
        }
      }
      fail(store, patientId, error, deps);
      return;
    }
  }
}

/** Begin Examination: a new clientRequestId per user start (Req 7.13). */
export async function beginExamination(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  deps: ActionDeps,
): Promise<void> {
  if (examinationBusy(entryOf(store, patientId), deps.now())) return;
  await sendExamination(store, client, patientId, deps.newId(), deps, 'Examination started');
}

/**
 * After the facility connection came back (the gate went through Awakening), re-sends
 * the lost request with its original clientRequestId (Req 7.11). No effect otherwise.
 */
export async function resumeExamination(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  deps: ActionDeps,
): Promise<void> {
  const entry = entryOf(store, patientId);
  if (!entry.recover || entry.clientRequestId === null || examinationBusy(entry, deps.now())) {
    return;
  }
  await sendExamination(
    store,
    client,
    patientId,
    entry.clientRequestId,
    deps,
    'Re-sending the Examination request',
  );
}

/**
 * Continue after BASELINE_FAILED (Req 7.3): a second synchronous request. A lost answer
 * is not re-sent (continue has no clientRequestId); the Examination is polled by id
 * instead, which shows RUNNING, the result, or BASELINE_FAILED if continue never arrived.
 */
export async function continueExamination(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  examinationId: string,
  deps: ActionDeps,
): Promise<void> {
  if (examinationBusy(entryOf(store, patientId), deps.now())) return;
  store.getState().setExaminationPending(patientId, null);
  store.getState().announce('Examination continued');
  try {
    await receive(store, client, patientId, await client.continueExamination(examinationId), deps);
  } catch (error) {
    if (isLostRequest(error)) {
      store.getState().updateExamination(patientId, (entry) => ({ ...entry, pending: false }));
      await pollExamination(store, client, patientId, examinationId, 'RUNNING', deps);
      return;
    }
    fail(store, patientId, error, deps);
  }
}

/**
 * Loads the Patient's latest recorded Examination once (after Admission or a reload). A
 * RUNNING one is polled (Req 7.11: reload into a RUNNING Examination).
 */
export async function loadLatestExamination(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  deps: ActionDeps,
): Promise<void> {
  const state = store.getState();
  const examinationId = state.patients.byId[patientId]?.latestExaminationId;
  const entry = state.examination.byPatient[patientId];
  if (examinationId === undefined || entry !== undefined) return;
  state.setExaminationPending(patientId, null);
  let view: ExaminationView;
  try {
    view = await client.getExamination(examinationId);
  } catch (error) {
    if (!reportApiFailure(store, error, deps)) {
      store
        .getState()
        .setExaminationError(patientId, 'The latest Examination could not be loaded.');
    }
    return;
  }
  // Loaded as history: these flatlines are never Newly_Observed_Flatlines.
  store.getState().markFlatlinesSeen(examinationResults(view));
  store.getState().setExaminationView(patientId, view);
  if (view.status === 'RUNNING') {
    store.getState().announce(examinationAnnouncement(view));
    await pollExamination(store, client, patientId, view.id, view.status, deps);
  }
}

/** Admission (Req 6.1, 3.5): select at once, then `POST /patients/:id/admit` to record activity. */
export async function admitPatient(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  deps: ActionDeps,
): Promise<void> {
  store.getState().selectPatient(patientId);
  try {
    store.getState().updatePatient(await client.admitPatient(patientId));
  } catch (error) {
    // Selection is client state; a failed activity touch changes nothing visible.
    reportApiFailure(store, error, deps);
  }
}
