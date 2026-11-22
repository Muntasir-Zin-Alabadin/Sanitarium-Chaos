import type {
  AutopsyView,
  DecayStage,
  ExaminationView,
  FindingView,
  NotCoveredView,
  PatientView,
  SessionView,
  TreatmentView,
  VerificationView,
} from '@sanitarium/contracts';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import {
  darkeningToken,
  newFlatlines,
  type FlatlineCandidate,
  type PendingDarkening,
} from '@/lib/decay/darkening';
import type { LimitNotice, ResendNotice } from '@/lib/examination/notices';
import type { PollState } from '@/lib/examination/polling';
import type { TokenPersistence, TokenState } from '@/lib/session/token-store';
import { gateReducer, initialGateState, type GateEvent, type GateState } from './awakening';
import { mirrorSelectionToUrl } from './selection-url';

// Zustand store (design 4.3.1): slices gate, session, patients, selection, examination,
// findings, care (Autopsy, Verify Cure, Apply Treatment and Reset). The gate slice is the
// state of the pure Awakening reducer (./awakening.ts). Treatment_State lives on each
// PatientView and is replaced from Backend responses only.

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

/** Status checks of a RUNNING Examination (Req 29.7 to 29.9). */
export interface ExaminationPoll {
  examinationId: string;
  /** Identifies one polling loop; a newer loop or a new request makes older ones stop. */
  runId: string;
  state: PollState;
}

/** One Patient's latest Examination as seen by this page. */
export interface ExaminationEntry {
  view: ExaminationView | null;
  /** A `POST /examinations` (or continue) request is in flight (including re-sends). */
  pending: boolean;
  /** clientRequestId of the last start request; re-sends reuse it (Req 7.11, 7.13). */
  clientRequestId: string | null;
  /** Plain error text for the panel; never a body, token or internals. */
  error: string | null;
  /** Polling state; null when no RUNNING Examination was observed. */
  poll: ExaminationPoll | null;
  /** The last request was lost and is re-sent with the same clientRequestId. */
  resend: ResendNotice | null;
  /** Capacity, quota or request-rate rejection with its retry time. */
  limit: LimitNotice | null;
  /** The facility connection was lost during the request: re-send once it is back. */
  recover: boolean;
}

export interface ExaminationSlice {
  byPatient: Record<string, ExaminationEntry>;
}

export interface FindingsSlice {
  byId: Record<string, FindingView>;
}

/** Autopsy and Verify Cure state of one finding, from Backend responses only. */
export interface FindingCareEntry {
  autopsy: AutopsyView | null;
  /** Verify Cure attempts, oldest first (`GET /findings/:id` order, then new attempts). */
  verifications: VerificationView[];
  /** Last Verify Cure answer for a non-primary finding (Req 18.12). */
  notCovered: NotCoveredView | null;
  /** `GET /findings/:id` was loaded (or attempted) once. */
  loaded: boolean;
  pending: 'autopsy' | 'verify' | 'load' | null;
  error: string | null;
}

/** Apply Treatment and Reset state of one Patient. */
export interface TreatmentOpEntry {
  pending: 'apply' | 'reset' | null;
  /** Confirmation text built from the last Backend response (Req 17.4, 19.5). */
  notice: string | null;
  error: string | null;
}

export interface CareSlice {
  byFinding: Record<string, FindingCareEntry>;
  byPatient: Record<string, TreatmentOpEntry>;
}

/**
 * Flatline observation (design 4.3.1, 4.3.8.3). `seenResultIds` holds every flatline result
 * loaded as history or already observed, so those never count as a Newly_Observed_Flatline.
 */
export interface FlatlinesSlice {
  seenResultIds: ReadonlySet<string>;
  /** DARK darkening token for the open Room (consumed once by its DecayScope). */
  pendingDarkening: PendingDarkening | null;
  /** Response sequence number of the last response with a Newly_Observed_Flatline. */
  pendingAlarm: number | null;
  /** Patient of that response (the alarm announcement names it). */
  alarmPatientId: string | null;
  /** Counts observed responses. */
  responseSeq: number;
}

export interface AppState {
  gate: GateSlice;
  session: SessionSlice;
  patients: PatientsSlice;
  selection: SelectionSlice;
  examination: ExaminationSlice;
  findings: FindingsSlice;
  care: CareSlice;
  flatlines: FlatlinesSlice;
  /** Latest facility message for the single polite live region (null: gate text). */
  announcement: string | null;
  /** Counts `announce` calls, so a repeated message is queued again by the announcer. */
  announcementSeq: number;
  /**
   * Decay_Stage of the view on screen (open Room or Admissions ward); the header and the
   * Status_Area follow it (design 4.3.3). The Awakening_Screen ignores it and uses STERILE.
   */
  viewStage: DecayStage;
  setViewStage(stage: DecayStage): void;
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
  /** A new request starts: clears error, polling, re-send, limit and recover. */
  setExaminationPending(patientId: string, clientRequestId: string | null): void;
  /**
   * Stores the view, clears pending, error, re-send, limit and recover, and indexes its
   * findings. Polling state is kept (a status check also stores its view).
   */
  setExaminationView(patientId: string, view: ExaminationView): void;
  setExaminationError(patientId: string, error: string): void;
  /** Any other change of one Examination entry (polling, re-send, limit, recover). */
  updateExamination(patientId: string, change: (entry: ExaminationEntry) => ExaminationEntry): void;
  /** Replaces the Treatment_State of one Patient with a Backend response's TreatmentView. */
  setPatientTreatment(patientId: string, treatment: TreatmentView): void;
  updateFindingCare(findingId: string, change: (entry: FindingCareEntry) => FindingCareEntry): void;
  updateTreatmentOp(patientId: string, change: (entry: TreatmentOpEntry) => TreatmentOpEntry): void;
  announce(message: string | null): void;
  /** Results loaded as history (any `GET` that is not a polling tick): never new. */
  markFlatlinesSeen(results: readonly FlatlineCandidate[]): void;
  /**
   * Called by the response handlers of `POST /examinations`, continue, the polling
   * controller and Verify Cure. Returns the flatline results not seen before and adds
   * them; sets the darkening token when the response's Patient is the open Room.
   */
  observeFlatlines<T extends FlatlineCandidate>(patientId: string, results: readonly T[]): T[];
  /** The Room's DecayScope used the darkening token of this response. */
  consumeDarkening(responseSeq: number): void;
}

export const EMPTY_EXAMINATION_ENTRY: ExaminationEntry = {
  view: null,
  pending: false,
  clientRequestId: null,
  error: null,
  poll: null,
  resend: null,
  limit: null,
  recover: false,
};

export const EMPTY_FINDING_CARE: FindingCareEntry = {
  autopsy: null,
  verifications: [],
  notCovered: null,
  loaded: false,
  pending: null,
  error: null,
};

export const EMPTY_TREATMENT_OP: TreatmentOpEntry = { pending: null, notice: null, error: null };

export function createAppStore() {
  return createStore<AppState>()((set, get) => ({
    gate: initialGateState(),
    session: { token: null, persistence: null, view: null, previousExpired: false },
    patients: { ids: [], byId: {} },
    selection: { patientId: null },
    examination: { byPatient: {} },
    findings: { byId: {} },
    care: { byFinding: {}, byPatient: {} },
    flatlines: {
      seenResultIds: new Set<string>(),
      pendingDarkening: null,
      pendingAlarm: null,
      alarmPatientId: null,
      responseSeq: 0,
    },
    announcement: null,
    announcementSeq: 0,
    viewStage: 'STERILE',

    setViewStage: (viewStage) => set((s) => (s.viewStage === viewStage ? s : { viewStage })),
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
      set((s) =>
        s.selection.patientId === patientId
          ? { selection: { patientId } }
          : {
              selection: { patientId },
              // A token belongs to the Room that was open for its response.
              flatlines: { ...s.flatlines, pendingDarkening: null },
            },
      );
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
          poll: null,
          resend: null,
          limit: null,
          recover: false,
          clientRequestId: clientRequestId ?? entry.clientRequestId,
        })),
      ),
    setExaminationView: (patientId, view) =>
      set((s) => {
        const byId = { ...s.findings.byId };
        for (const finding of view.findings) byId[finding.id] = finding;
        return {
          ...withEntry(s, patientId, (entry) => ({
            ...entry,
            view,
            pending: false,
            error: null,
            resend: null,
            limit: null,
            recover: false,
          })),
          findings: { byId },
        };
      }),
    setExaminationError: (patientId, error) =>
      set((s) =>
        withEntry(s, patientId, (entry) => ({ ...entry, pending: false, resend: null, error })),
      ),
    updateExamination: (patientId, change) => set((s) => withEntry(s, patientId, change)),
    setPatientTreatment: (patientId, treatment) =>
      set((s) => {
        const patient = s.patients.byId[patientId];
        if (patient === undefined) return s;
        return {
          patients: {
            ...s.patients,
            byId: { ...s.patients.byId, [patientId]: { ...patient, treatment } },
          },
        };
      }),
    updateFindingCare: (findingId, change) =>
      set((s) => ({
        care: {
          ...s.care,
          byFinding: {
            ...s.care.byFinding,
            [findingId]: change(s.care.byFinding[findingId] ?? EMPTY_FINDING_CARE),
          },
        },
      })),
    updateTreatmentOp: (patientId, change) =>
      set((s) => ({
        care: {
          ...s.care,
          byPatient: {
            ...s.care.byPatient,
            [patientId]: change(s.care.byPatient[patientId] ?? EMPTY_TREATMENT_OP),
          },
        },
      })),
    announce: (announcement) =>
      set((s) => ({ announcement, announcementSeq: s.announcementSeq + 1 })),
    markFlatlinesSeen: (results) =>
      set((s) => {
        const fresh = newFlatlines(s.flatlines.seenResultIds, results);
        if (fresh.length === 0) return s;
        const seenResultIds = new Set(s.flatlines.seenResultIds);
        for (const r of fresh) seenResultIds.add(r.id);
        return { flatlines: { ...s.flatlines, seenResultIds } };
      }),
    observeFlatlines: (patientId, results) => {
      const s = get();
      const fresh = newFlatlines(s.flatlines.seenResultIds, results);
      const responseSeq = s.flatlines.responseSeq + 1;
      const seenResultIds = new Set(s.flatlines.seenResultIds);
      for (const r of fresh) seenResultIds.add(r.id);
      const token = darkeningToken({
        newCount: fresh.length,
        patientId,
        openPatientId: s.selection.patientId,
        responseSeq,
      });
      set({
        flatlines: {
          seenResultIds: fresh.length === 0 ? s.flatlines.seenResultIds : seenResultIds,
          pendingDarkening: token ?? s.flatlines.pendingDarkening,
          pendingAlarm: fresh.length === 0 ? s.flatlines.pendingAlarm : responseSeq,
          alarmPatientId: fresh.length === 0 ? s.flatlines.alarmPatientId : patientId,
          responseSeq,
        },
      });
      return fresh;
    },
    consumeDarkening: (responseSeq) =>
      set((s) =>
        s.flatlines.pendingDarkening?.responseSeq === responseSeq
          ? { flatlines: { ...s.flatlines, pendingDarkening: null } }
          : s,
      ),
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
