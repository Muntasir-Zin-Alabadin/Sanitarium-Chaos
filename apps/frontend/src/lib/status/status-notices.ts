import { RESET_ALREADY_INITIAL_NOTICE } from '@/lib/care/view-model';
import { limitNoticeText, pollNoticeText, type LimitNotice } from '@/lib/examination/notices';
import { stoppedNotice } from '@/lib/examination/view-model';
import { MEMORY_ONLY_NOTICE, type TokenPersistence } from '@/lib/session/token-store';
import type { ExaminationEntry, TreatmentOpEntry } from '@/state/store';

// Mandatory notices of the Status_Area (design 4.3.9.4, Req 27.27). Pure: the list is
// rebuilt from the store on every change. Notices are keyed by kind; a new notice of a
// kind replaces the old one instead of stacking.

export const PREVIOUS_SESSION_EXPIRED_NOTICE = 'Your previous session expired';

export type StatusNoticeKind =
  | 'STORAGE_FALLBACK'
  | 'SESSION_EXPIRED'
  | 'CAPACITY'
  | 'EXECUTION_QUOTA'
  | 'REQUEST_RATE'
  | 'EXAMINATION_STATUS'
  | 'POLLING_STOPPED'
  | 'RESET_ALREADY_INITIAL';

export type StatusSeverity = 'NOTICE' | 'WARNING' | 'ERROR';

export interface StatusNotice {
  kind: StatusNoticeKind;
  severity: StatusSeverity;
  /** Full text, never truncated. */
  text: string;
  /** Optional secondary retry key, enabled from `retryAtMs` (Retry-After). */
  retry?: { label: string; retryAtMs: number };
}

/** Icon shown with the severity text (never the only cue, Req 28.2). */
export const SEVERITY_ICON: Readonly<Record<StatusSeverity, string>> = {
  NOTICE: 'i',
  WARNING: '!',
  ERROR: '✕',
};

/** Replaces the notice of the same kind in place, or appends a new kind. */
export function upsertNotice(
  notices: readonly StatusNotice[],
  notice: StatusNotice,
): StatusNotice[] {
  const at = notices.findIndex((n) => n.kind === notice.kind);
  if (at === -1) return [...notices, notice];
  return notices.map((n, i) => (i === at ? notice : n));
}

const LIMIT_KIND: Readonly<Record<LimitNotice['kind'], StatusNoticeKind>> = {
  CAPACITY: 'CAPACITY',
  QUOTA: 'EXECUTION_QUOTA',
  RATE: 'REQUEST_RATE',
};

export interface StatusInput {
  persistence: TokenPersistence | null;
  previousExpired: boolean;
  /** Examination entry of the open Patient, or null on the ward. */
  examination: ExaminationEntry | null;
  /** Apply Treatment / Reset state of the open Patient, or null on the ward. */
  treatmentOp: TreatmentOpEntry | null;
  /**
   * Session creation was rejected for capacity (gate CAPACITY, Req 21.13): the scheduled
   * wait before the next automatic attempt. Absent or null otherwise.
   */
  admissionCapacityWaitMs?: number | null;
  formatTime?: (iso: string) => string;
}

export const ADMISSIONS_CLOSED_TITLE = 'ADMISSIONS TEMPORARILY CLOSED';

/** Status_Area text of the gate capacity notice; the gate retries by itself. */
export function admissionCapacityText(waitMs: number | null): string {
  const seconds = Math.max(1, Math.round((waitMs ?? 0) / 1000));
  return `${ADMISSIONS_CLOSED_TITLE}: The facility is at capacity. A new admission attempt starts in about ${seconds} ${seconds === 1 ? 'second' : 'seconds'}. No action is needed.`;
}

/** Every active mandatory notice, at most one per kind. */
export function statusNotices(input: StatusInput): StatusNotice[] {
  let notices: StatusNotice[] = [];
  const add = (notice: StatusNotice) => {
    notices = upsertNotice(notices, notice);
  };
  if (input.persistence === 'memory') {
    add({ kind: 'STORAGE_FALLBACK', severity: 'WARNING', text: MEMORY_ONLY_NOTICE });
  }
  if (input.previousExpired) {
    add({ kind: 'SESSION_EXPIRED', severity: 'NOTICE', text: PREVIOUS_SESSION_EXPIRED_NOTICE });
  }
  if (input.admissionCapacityWaitMs !== undefined && input.admissionCapacityWaitMs !== null) {
    add({
      kind: 'CAPACITY',
      severity: 'WARNING',
      text: admissionCapacityText(input.admissionCapacityWaitMs),
    });
  }
  const entry = input.examination;
  const limit = entry?.limit ?? null;
  if (limit !== null) {
    const text = limitNoticeText(limit, input.formatTime);
    add({
      kind: LIMIT_KIND[limit.kind],
      severity: 'WARNING',
      text: [text.title, ...text.lines].join(' '),
      retry: { label: 'Retry Examination', retryAtMs: limit.retryAtMs },
    });
  }
  const view = entry?.view ?? null;
  const stopped = view === null ? null : stoppedNotice(view);
  if (stopped !== null) {
    add({
      kind: 'EXAMINATION_STATUS',
      severity: 'ERROR',
      text: `${stopped.title}: ${stopped.completed} completed, ${stopped.notExecuted} not executed. ${stopped.reason} ${stopped.kept}`,
      // Req 7.8: the notice offers a new Examination (never before a pending Retry-After).
      retry: { label: 'Start a new Examination', retryAtMs: limit?.retryAtMs ?? 0 },
    });
  }
  const poll = entry?.poll ?? null;
  if (poll !== null && poll.state.phase === 'STOPPED') {
    const text = pollNoticeText(poll.state);
    if (text !== null) {
      add({
        kind: 'POLLING_STOPPED',
        severity: 'WARNING',
        text: [text.title, ...text.lines].join(' '),
      });
    }
  }
  if (input.treatmentOp?.notice === RESET_ALREADY_INITIAL_NOTICE) {
    add({ kind: 'RESET_ALREADY_INITIAL', severity: 'NOTICE', text: RESET_ALREADY_INITIAL_NOTICE });
  }
  return notices;
}
