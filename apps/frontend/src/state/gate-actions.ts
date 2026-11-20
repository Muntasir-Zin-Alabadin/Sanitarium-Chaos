import { isApiError } from '@/lib/api/api-error';
import { isConnectionLoss, outcomeFromError } from './awakening';
import { readPatientParam } from './selection-url';
import type { AppStore } from './store';

// Glue between API failures and the Awakening machine (design 3.10, Req 2.7). Facility
// components call reportApiFailure from their catch blocks; the gate then shows the
// Awakening screen again (connection loss) or starts a new Session (SESSION_EXPIRED).

/**
 * Routes an API failure seen while ACTIVE. Returns true when the gate took it over
 * (the caller then shows nothing else), false when the caller must handle it.
 */
export function reportApiFailure(
  store: AppStore,
  error: unknown,
  deps: { now: () => number; random: () => number; online: () => boolean },
): boolean {
  const state = store.getState();
  if (state.gate.status !== 'ACTIVE') return false;
  if (isApiError(error) && error.kind === 'http' && error.code === 'SESSION_EXPIRED') {
    state.dispatchGate({ type: 'SESSION_EXPIRED' });
    return true;
  }
  const outcome = outcomeFromError(error, deps.online());
  if (!isConnectionLoss(outcome)) return false;
  state.dispatchGate({ type: 'CONNECTION_LOST', outcome, now: deps.now(), random: deps.random() });
  return true;
}

/**
 * "Your previous session expired" (Req 2.7) also applies when a token loaded from
 * browser storage no longer has a Session and POST /sessions had to create one.
 */
export function previousSessionWasLost(
  tokenFromStorage: boolean,
  sessionCreated: boolean,
): boolean {
  return tokenFromStorage && sessionCreated;
}

export type SelectionRestore =
  { kind: 'select'; patientId: string } | { kind: 'clear' } | { kind: 'none' };

/**
 * Selection restored from `?patient=` after the Session is ACTIVE: kept only when the id
 * is one of this Session's Patients; any other value is removed from the address bar.
 */
export function restoreSelection(search: string, patientIds: readonly string[]): SelectionRestore {
  const hasParam = new URLSearchParams(search).has('patient');
  const patientId = readPatientParam(search);
  if (patientId !== null && patientIds.includes(patientId)) return { kind: 'select', patientId };
  return hasParam ? { kind: 'clear' } : { kind: 'none' };
}
