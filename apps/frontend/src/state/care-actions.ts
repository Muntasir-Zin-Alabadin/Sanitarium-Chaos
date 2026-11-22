import { labelForGenSource, type TreatmentView } from '@sanitarium/contracts';
import { isApiError } from '@/lib/api/api-error';
import type { ApiClient } from '@/lib/api/client';
import { verificationResults } from '@/lib/decay/darkening';
import {
  isNotCovered,
  resetResultNotice,
  treatmentResultNotice,
  verifyAnnouncement,
} from '@/lib/care/view-model';
import type { ActionDeps } from './examination-actions';
import { reportApiFailure } from './gate-actions';
import {
  EMPTY_FINDING_CARE,
  EMPTY_TREATMENT_OP,
  type AppStore,
  type FindingCareEntry,
  type TreatmentOpEntry,
} from './store';

type CareChange = (entry: FindingCareEntry) => FindingCareEntry;

// Autopsy, Verify Cure, Apply Treatment and Reset actions (design 4.3.1, 4.3.2). Every
// visible result comes from a Backend response (Req 17.4); failures go through
// reportApiFailure first, so connection loss and SESSION_EXPIRED reach the gate.

export type CareClient = Pick<
  ApiClient,
  'requestAutopsy' | 'getFinding' | 'applyTreatment' | 'resetPatient' | 'verifyCure'
>;

type CareDeps = Pick<ActionDeps, 'now' | 'random' | 'online'>;

export type CareAction = 'autopsy' | 'load' | 'verify' | 'apply' | 'reset';

const TIMEOUT_TEXT: Readonly<Record<CareAction, string>> = {
  autopsy: 'No response within 25 s. Request the autopsy again; a finished report is returned.',
  load: 'No response within 15 s. The Verify Cure history could not be loaded.',
  verify: 'No response within 20 s. You may run Verify Cure again; each run is a new attempt.',
  apply: 'No response within 15 s. Applying the treatment again is safe.',
  reset: 'No response within 15 s. Resetting again is safe.',
};

const FAILED_TEXT: Readonly<Record<CareAction, string>> = {
  autopsy: 'The autopsy request failed.',
  load: 'The Verify Cure history could not be loaded.',
  verify: 'The Verify Cure request failed.',
  apply: 'The treatment request failed.',
  reset: 'The reset request failed.',
};

/** Plain text for a failed care call the gate did not take over (no internals). */
export function careErrorText(error: unknown, action: CareAction): string {
  if (!isApiError(error)) return FAILED_TEXT[action];
  if (error.kind === 'timeout') return TIMEOUT_TEXT[action];
  if (error.kind === 'http') {
    const wait =
      error.retryAfterSeconds === undefined ? '' : ` Try again in ${error.retryAfterSeconds} s.`;
    switch (error.code) {
      case 'EXAMINATION_IN_PROGRESS':
        return 'An Examination is running for this patient. Try again when it finishes.';
      case 'NOT_APPLICABLE':
        return action === 'autopsy'
          ? 'No autopsy is available for a valid rejection.'
          : 'Only the code suggestion is available for this patient.';
      case 'RATE_LIMITED':
        return `The execution quota for this session is used up.${wait}`;
      case 'CAPACITY':
        return `The facility is at capacity.${wait || ' Try again shortly.'}`;
      case 'NOT_FOUND':
        return 'This record is no longer available.';
      default:
        break;
    }
  }
  return FAILED_TEXT[action];
}

/** Routes a failure: the gate first, else plain text. Returns the text shown (or null). */
function failureText(
  store: AppStore,
  error: unknown,
  action: CareAction,
  deps: CareDeps,
): string | null {
  if (reportApiFailure(store, error, deps)) return null;
  const text = careErrorText(error, action);
  if (action !== 'load') store.getState().announce(text);
  return text;
}

function findingEntry(store: AppStore, findingId: string) {
  return store.getState().care.byFinding[findingId] ?? EMPTY_FINDING_CARE;
}

/** `POST /findings/:id/autopsy`; a repeat returns the stored report. */
export async function requestAutopsy(
  store: AppStore,
  client: CareClient,
  findingId: string,
  deps: CareDeps,
): Promise<void> {
  if (findingEntry(store, findingId).pending !== null) return;
  const update = (change: CareChange) => store.getState().updateFindingCare(findingId, change);
  update((e) => ({ ...e, pending: 'autopsy', error: null }));
  store.getState().announce('Autopsy requested');
  try {
    const autopsy = await client.requestAutopsy(findingId);
    update((e) => ({ ...e, autopsy, pending: null, error: null }));
    store.getState().announce(`Autopsy report ready (${labelForGenSource(autopsy.report.source)})`);
  } catch (error) {
    const text = failureText(store, error, 'autopsy', deps);
    update((e) => ({ ...e, pending: null, error: text ?? 'The facility connection was lost.' }));
  }
}

/** `GET /findings/:id` once: the stored Autopsy and the Verify Cure attempts (after a reload). */
export async function loadFindingDetail(
  store: AppStore,
  client: CareClient,
  findingId: string,
  deps: CareDeps,
): Promise<void> {
  const entry = findingEntry(store, findingId);
  if (entry.loaded || entry.pending !== null) return;
  const update = (change: CareChange) => store.getState().updateFindingCare(findingId, change);
  update((e) => ({ ...e, pending: 'load' }));
  try {
    const detail = await client.getFinding(findingId);
    store.getState().markFlatlinesSeen(verificationResults(detail.verifications));
    update((e) => ({
      ...e,
      autopsy: e.autopsy ?? detail.autopsy ?? null,
      verifications: detail.verifications,
      loaded: true,
      pending: null,
    }));
  } catch (error) {
    // The history is optional context: the panels stay usable, so no error text is shown.
    reportApiFailure(store, error, deps);
    update((e) => ({ ...e, loaded: true, pending: null }));
  }
}

/**
 * `POST /findings/:id/verify-cure`: each call is a new attempt. The attempt's treatment
 * snapshot refreshes the Patient's Treatment_State in the store when it is not older.
 */
export async function verifyCure(
  store: AppStore,
  client: CareClient,
  patientId: string,
  findingId: string,
  deps: CareDeps,
): Promise<void> {
  if (findingEntry(store, findingId).pending !== null) return;
  const update = (change: CareChange) => store.getState().updateFindingCare(findingId, change);
  update((e) => ({ ...e, pending: 'verify', error: null }));
  store.getState().announce('Verify Cure running');
  try {
    const response = await client.verifyCure(findingId);
    if (isNotCovered(response)) {
      update((e) => ({ ...e, notCovered: response, pending: null, error: null }));
    } else {
      store.getState().observeFlatlines(patientId, verificationResults([response]));
      update((e) => ({
        ...e,
        verifications: [...e.verifications, response],
        notCovered: null,
        pending: null,
        error: null,
      }));
      const patient = store.getState().patients.byId[patientId];
      const snapshot = response.treatmentSnapshot;
      if (patient !== undefined && snapshot.version >= patient.treatment.version) {
        store.getState().setPatientTreatment(patientId, { ...patient.treatment, ...snapshot });
      }
    }
    store.getState().announce(verifyAnnouncement(response));
  } catch (error) {
    const text = failureText(store, error, 'verify', deps);
    update((e) => ({ ...e, pending: null, error: text ?? 'The facility connection was lost.' }));
  }
}

async function treatmentOp(
  store: AppStore,
  patientId: string,
  action: 'apply' | 'reset',
  call: () => Promise<{ notice: string; treatment: TreatmentView }>,
  deps: CareDeps,
): Promise<void> {
  const current = store.getState().care.byPatient[patientId] ?? EMPTY_TREATMENT_OP;
  if (current.pending !== null) return;
  const update = (change: (entry: TreatmentOpEntry) => TreatmentOpEntry) =>
    store.getState().updateTreatmentOp(patientId, change);
  update((e) => ({ ...e, pending: action, error: null }));
  try {
    const { notice, treatment } = await call();
    store.getState().setPatientTreatment(patientId, treatment);
    update(() => ({ pending: null, notice, error: null }));
    store.getState().announce(notice);
  } catch (error) {
    const text = failureText(store, error, action, deps);
    update((e) => ({ ...e, pending: null, error: text ?? 'The facility connection was lost.' }));
  }
}

/** `POST /patients/:id/treatment` (Req 17.2, 17.4): the confirmation comes from the response. */
export function applyTreatment(
  store: AppStore,
  client: CareClient,
  patientId: string,
  deps: CareDeps,
): Promise<void> {
  return treatmentOp(
    store,
    patientId,
    'apply',
    async () => {
      const response = await client.applyTreatment(patientId);
      return { notice: treatmentResultNotice(response), treatment: response.treatment };
    },
    deps,
  );
}

/** `POST /patients/:id/reset` (Req 19.1, 19.5): history is kept and the notice says so. */
export function resetPatient(
  store: AppStore,
  client: CareClient,
  patientId: string,
  deps: CareDeps,
): Promise<void> {
  return treatmentOp(
    store,
    patientId,
    'reset',
    async () => {
      const response = await client.resetPatient(patientId);
      return { notice: resetResultNotice(response), treatment: response.treatment };
    },
    deps,
  );
}

/** Copies text with the Clipboard API; call only from a user event handler. */
export async function copyToClipboard(
  text: string,
  clipboard: Pick<Clipboard, 'writeText'> | undefined,
): Promise<boolean> {
  if (clipboard === undefined) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
