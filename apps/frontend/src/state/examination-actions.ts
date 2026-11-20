import type { ExaminationView } from '@sanitarium/contracts';
import { isApiError } from '@/lib/api/api-error';
import type { ApiClient } from '@/lib/api/client';
import { examinationAnnouncement } from '@/lib/examination/view-model';
import { reportApiFailure } from './gate-actions';
import { EMPTY_EXAMINATION_ENTRY, type AppStore } from './store';

// Examination flow actions (design 4.3.1, 4.3.2). `POST /examinations` is one synchronous
// request with a 105 s timeout. The re-send with the same clientRequestId after a
// timeout, and polling after a 202, are task 3.14; here a 202 view is shown as recorded.

export type ExaminationClient = Pick<
  ApiClient,
  'startExamination' | 'continueExamination' | 'getExamination' | 'admitPatient'
>;

export interface ActionDeps {
  /** New clientRequestId (a UUID). */
  newId: () => string;
  now: () => number;
  random: () => number;
  online: () => boolean;
}

/** Plain text for a failed Examination call the gate did not take over. */
export function examinationErrorText(error: unknown): string {
  if (!isApiError(error)) return 'The Examination request failed.';
  if (error.kind === 'timeout') {
    return 'No response within 105 s. The Examination may still be running; reload the page to see its result.';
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

function finish(store: AppStore, patientId: string, view: ExaminationView) {
  const state = store.getState();
  state.setExaminationView(patientId, view);
  state.announce(examinationAnnouncement(view));
}

function fail(store: AppStore, patientId: string, error: unknown, deps: ActionDeps) {
  const taken = reportApiFailure(store, error, deps);
  const state = store.getState();
  if (taken) {
    state.setExaminationError(patientId, 'The facility connection was lost.');
    return;
  }
  const text = examinationErrorText(error);
  state.setExaminationError(patientId, text);
  state.announce(text);
}

function isPending(store: AppStore, patientId: string): boolean {
  return (store.getState().examination.byPatient[patientId] ?? EMPTY_EXAMINATION_ENTRY).pending;
}

/** Begin Examination: a new clientRequestId per user start (Req 7.13). */
export async function beginExamination(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  deps: ActionDeps,
): Promise<void> {
  if (isPending(store, patientId)) return;
  const clientRequestId = deps.newId();
  store.getState().setExaminationPending(patientId, clientRequestId);
  store.getState().announce('Examination started');
  try {
    const { data } = await client.startExamination({ patientId, clientRequestId });
    finish(store, patientId, data);
  } catch (error) {
    fail(store, patientId, error, deps);
  }
}

/** Continue after BASELINE_FAILED (Req 7.3): a second synchronous request. */
export async function continueExamination(
  store: AppStore,
  client: ExaminationClient,
  patientId: string,
  examinationId: string,
  deps: ActionDeps,
): Promise<void> {
  if (isPending(store, patientId)) return;
  store.getState().setExaminationPending(patientId, null);
  store.getState().announce('Examination continued');
  try {
    finish(store, patientId, await client.continueExamination(examinationId));
  } catch (error) {
    fail(store, patientId, error, deps);
  }
}

/** Loads the Patient's latest recorded Examination once (after Admission or a reload). */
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
  try {
    store.getState().setExaminationView(patientId, await client.getExamination(examinationId));
  } catch (error) {
    if (!reportApiFailure(store, error, deps)) {
      store
        .getState()
        .setExaminationError(patientId, 'The latest Examination could not be loaded.');
    }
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
