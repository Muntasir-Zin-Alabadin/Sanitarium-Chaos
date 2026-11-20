import type { PatientView, SessionView } from '@sanitarium/contracts';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { TokenPersistence, TokenState } from '@/lib/session/token-store';
import { mirrorSelectionToUrl } from './selection-url';

// Zustand store skeleton (design 4.3.1): slices gate, session, patients, selection.
// The examination, findings, treatment and verification slices, and the pure gate
// reducer (task 1.17), are added by later tasks.

/** Awakening gate states (design 3.10). */
export type GateStatus =
  | 'CHECKING'
  | 'WAKING'
  | 'FAILED'
  | 'READY'
  | 'SESSION_INIT'
  | 'CAPACITY'
  | 'ACTIVE';

export interface GateSlice {
  status: GateStatus;
}

export interface SessionSlice {
  /** Held in memory only; the token store owns persistence. Never rendered or logged. */
  token: string | null;
  persistence: TokenPersistence | null;
  view: SessionView | null;
  /** Show "Your previous session expired" (Req 2.7). */
  previousExpired: boolean;
}

export interface PatientsSlice {
  ids: string[];
  byId: Record<string, PatientView>;
}

export interface SelectionSlice {
  patientId: string | null;
}

export interface AppState {
  gate: GateSlice;
  session: SessionSlice;
  patients: PatientsSlice;
  selection: SelectionSlice;
  setGateStatus(status: GateStatus): void;
  setToken(state: TokenState, options?: { previousExpired?: boolean }): void;
  setSessionView(view: SessionView): void;
  setPatients(patients: readonly PatientView[]): void;
  /** Sets the selection; `mirror` (default true) writes `?patient=` with replaceState. */
  selectPatient(patientId: string | null, options?: { mirror?: boolean }): void;
}

export function createAppStore() {
  return createStore<AppState>()((set) => ({
    gate: { status: 'CHECKING' },
    session: { token: null, persistence: null, view: null, previousExpired: false },
    patients: { ids: [], byId: {} },
    selection: { patientId: null },

    setGateStatus: (status) => set({ gate: { status } }),
    setToken: (state, options) =>
      set((s) => ({
        session: {
          ...s.session,
          token: state.token,
          persistence: state.persistence,
          view: null,
          previousExpired: options?.previousExpired ?? s.session.previousExpired,
        },
      })),
    setSessionView: (view) => {
      set((s) => ({ session: { ...s.session, view } }));
      set(patientsState(view.patients));
    },
    setPatients: (patients) => set(patientsState(patients)),
    selectPatient: (patientId, options) => {
      set({ selection: { patientId } });
      if (options?.mirror ?? true) mirrorSelectionToUrl(patientId);
    },
  }));
}

function patientsState(patients: readonly PatientView[]): Pick<AppState, 'patients'> {
  const byId: Record<string, PatientView> = {};
  for (const patient of patients) byId[patient.id] = patient;
  return { patients: { ids: patients.map((p) => p.id), byId } };
}

export type AppStore = ReturnType<typeof createAppStore>;

/** The single app store. Module state only; browser storage is never read here. */
export const appStore = createAppStore();

export function useAppStore<T>(selector: (state: AppState) => T): T {
  return useStore(appStore, selector);
}
