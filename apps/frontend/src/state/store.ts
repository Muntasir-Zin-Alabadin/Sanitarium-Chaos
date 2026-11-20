import type { ExaminationView, FindingView, PatientView, SessionView } from '@sanitarium/contracts';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { TokenPersistence, TokenState } from '@/lib/session/token-store';
import { gateReducer, initialGateState, type GateEvent, type GateState } from './awakening';
import { mirrorSelectionToUrl } from './selection-url';

// Zustand store (design 4.3.1): slices gate, session, patients, selection, examination,
// findings. The gate slice is the state of the pure Awakening reducer (./awakening.ts).
// The treatment and verification slices are added by later tasks.

export type { GateStatus } from './awakening';

export type GateSlice = GateState;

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

/** One Patient's latest Examination as seen by this page. */
export interface ExaminationEntry {
  view: ExaminationView | null;
  /** A `POST /examinations` (or continue) request is in flight. */
  pending: boolean;
  /** clientRequestId of the last start request (Req 7.13; re-send arrives in 3.14). */
  clientRequestId: string | null;
  /** Plain error text for the panel; never a body, token or internals. */
  error: string | null;
}

export interface ExaminationSlice {
  byPatient: Record<string, ExaminationEntry>;
}

export interface FindingsSlice {
  byId: Record<string, FindingView>;
}

export interface AppState {
  gate: GateSlice;
  session: SessionSlice;
  patients: PatientsSlice;
  selection: SelectionSlice;
  examination: ExaminationSlice;
  findings: FindingsSlice;
  /** Latest facility message for the single polite live region (null: gate text). */
  announcement: string | null;
  /** Applies one Awakening event through the pure reducer. */
  dispatchGate(event: GateEvent): void;
  setToken(state: TokenState, options?: { previousExpired?: boolean }): void;
  setSessionView(view: SessionView): void;
  /** Shows or clears the "Your previous session expired" notice. */
  setPreviousExpired(previousExpired: boolean): void;
  setPatients(patients: readonly PatientView[]): void;
  /** Sets the selection; `mirror` (default true) writes `?patient=` with replaceState. */
  selectPatient(patientId: string | null, options?: { mirror?: boolean }): void;
  /** Replaces one PatientView (Admission response). */
  updatePatient(patient: PatientView): void;
  setExaminationPending(patientId: string, clientRequestId: string | null): void;
  /** Stores the view, clears pending and error, and indexes its findings. */
  setExaminationView(patientId: string, view: ExaminationView): void;
  setExaminationError(patientId: string, error: string): void;
  announce(message: string | null): void;
}

export const EMPTY_EXAMINATION_ENTRY: ExaminationEntry = {
  view: null,
  pending: false,
  clientRequestId: null,
  error: null,
};

export function createAppStore() {
  return createStore<AppState>()((set) => ({
    gate: initialGateState(),
    session: { token: null, persistence: null, view: null, previousExpired: false },
    patients: { ids: [], byId: {} },
    selection: { patientId: null },
    examination: { byPatient: {} },
    findings: { byId: {} },
    announcement: null,

    dispatchGate: (event) =>
      set((s) => {
        const gate = gateReducer(s.gate, event);
        return gate === s.gate ? s : { gate };
      }),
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
    setPreviousExpired: (previousExpired) =>
      set((s) => ({ session: { ...s.session, previousExpired } })),
    setPatients: (patients) => set(patientsState(patients)),
    selectPatient: (patientId, options) => {
      set({ selection: { patientId } });
      if (options?.mirror ?? true) mirrorSelectionToUrl(patientId);
    },
    updatePatient: (patient) =>
      set((s) =>
        Object.hasOwn(s.patients.byId, patient.id)
          ? { patients: { ...s.patients, byId: { ...s.patients.byId, [patient.id]: patient } } }
          : s,
      ),
    setExaminationPending: (patientId, clientRequestId) =>
      set((s) =>
        withEntry(s, patientId, (entry) => ({
          ...entry,
          pending: true,
          error: null,
          clientRequestId: clientRequestId ?? entry.clientRequestId,
        })),
      ),
    setExaminationView: (patientId, view) =>
      set((s) => {
        const byId = { ...s.findings.byId };
        for (const finding of view.findings) byId[finding.id] = finding;
        return {
          ...withEntry(s, patientId, (entry) => ({ ...entry, view, pending: false, error: null })),
          findings: { byId },
        };
      }),
    setExaminationError: (patientId, error) =>
      set((s) => withEntry(s, patientId, (entry) => ({ ...entry, pending: false, error }))),
    announce: (announcement) => set({ announcement }),
  }));
}

function withEntry(
  s: AppState,
  patientId: string,
  change: (entry: ExaminationEntry) => ExaminationEntry,
): Pick<AppState, 'examination'> {
  const entry = s.examination.byPatient[patientId] ?? EMPTY_EXAMINATION_ENTRY;
  return {
    examination: { byPatient: { ...s.examination.byPatient, [patientId]: change(entry) } },
  };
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
