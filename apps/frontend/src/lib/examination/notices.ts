import type { LimitName } from '@sanitarium/contracts';
import { isApiError } from '@/lib/api/api-error';
import { POLLING, type PollState } from './polling';

// Plain-text notices for the Examination panel: capacity and quota rejections (Req 29.9,
// 38.2, 38.4, 11.5), the re-send of a lost request (Req 7.11) and the status checks of a
// RUNNING Examination (Req 29.7). Pure functions; no internals, tokens or bodies.

/** Capacity wait when a 503 carries no Retry-After (design 11: 30 s). */
export const DEFAULT_CAPACITY_RETRY_SECONDS = 30;

/** A rejected Examination start and when a retry is allowed. */
export interface LimitNotice {
  /** CAPACITY: 503 slots full; QUOTA: per-Session execution quota; RATE: request window. */
  kind: 'CAPACITY' | 'QUOTA' | 'RATE';
  limitName?: LimitName;
  retryAfterSeconds: number;
  /** Clock value from which a retry is allowed. */
  retryAtMs: number;
  /** QUOTA only: executions left in this Session's window. */
  remaining?: number;
  /** QUOTA only: when the window resets (ISO time). */
  resetsAt?: string;
}

/** The limit notice of a rejected `POST /examinations` (or continue), or null. */
export function limitNoticeFromError(error: unknown, now: number): LimitNotice | null {
  if (!isApiError(error) || error.kind !== 'http') return null;
  const limit = error.error?.limit;
  const seconds = (fallback: number) =>
    Math.max(1, error.retryAfterSeconds ?? error.error?.retryAfterSeconds ?? fallback);
  if (error.status === 503 && error.code === 'CAPACITY') {
    const retryAfterSeconds = seconds(DEFAULT_CAPACITY_RETRY_SECONDS);
    return {
      kind: 'CAPACITY',
      ...(limit === undefined ? {} : { limitName: limit.name }),
      retryAfterSeconds,
      retryAtMs: now + retryAfterSeconds * 1000,
    };
  }
  if (error.status !== 429) return null;
  if (limit?.name === 'session_execution_quota') {
    const retryAfterSeconds = seconds(60);
    return {
      kind: 'QUOTA',
      limitName: limit.name,
      retryAfterSeconds,
      retryAtMs: now + retryAfterSeconds * 1000,
      ...(limit.remaining === undefined ? {} : { remaining: limit.remaining }),
      ...(limit.resetsAt === undefined ? {} : { resetsAt: limit.resetsAt }),
    };
  }
  const retryAfterSeconds = seconds(DEFAULT_CAPACITY_RETRY_SECONDS);
  return {
    kind: 'RATE',
    ...(limit === undefined ? {} : { limitName: limit.name }),
    retryAfterSeconds,
    retryAtMs: now + retryAfterSeconds * 1000,
  };
}

/** "45 s", "3 min", "2 h": a rough wait, never a countdown. */
export function waitText(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 90) return `${s} s`;
  if (s < 90 * 60) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}

export interface NoticeText {
  title: string;
  lines: string[];
}

const defaultFormatTime = (iso: string) => new Date(iso).toLocaleString();

/** Title and lines of the themed limit notice. */
export function limitNoticeText(
  notice: LimitNotice,
  formatTime: (iso: string) => string = defaultFormatTime,
): NoticeText {
  const retry = `A retry is available in about ${waitText(notice.retryAfterSeconds)}.`;
  switch (notice.kind) {
    case 'CAPACITY': {
      const what =
        notice.limitName === 'active_jobs'
          ? 'Every test-run slot of the facility is in use.'
          : notice.limitName === 'examination_slots'
            ? 'Every examination slot of the facility is in use.'
            : 'The facility is at capacity.';
      return {
        title: 'FACILITY AT CAPACITY',
        lines: [`${what} Nothing was run and nothing was counted.`, retry],
      };
    }
    case 'QUOTA': {
      const lines: string[] = [];
      lines.push(
        `Executions left in this session: ${notice.remaining ?? 0}. An Examination needs up to 11.`,
      );
      if (notice.resetsAt !== undefined) {
        lines.push(`The quota resets at ${formatTime(notice.resetsAt)}.`);
      }
      lines.push(retry);
      return { title: 'EXECUTION QUOTA USED UP', lines };
    }
    case 'RATE':
      return {
        title: 'TOO MANY REQUESTS',
        lines: ['The facility is receiving more requests than it accepts per minute.', retry],
      };
  }
}

/** Re-send of a lost `POST /examinations` with the same clientRequestId (Req 7.11). */
export interface ResendNotice {
  attempt: number;
  delayMs: number;
}

export function resendNoticeText(resend: ResendNotice): string {
  return (
    `The connection to the Examination request was lost. The same request is sent again ` +
    `in about ${waitText(resend.delayMs / 1000)} (re-send ${resend.attempt}); ` +
    `the facility never starts a second Examination for it.`
  );
}

/** Line shown while status checks of a RUNNING Examination run or after they stopped. */
export function pollNoticeText(state: PollState): NoticeText | null {
  if (state.phase !== 'STOPPED') {
    if (state.slowdown === 'capacity') {
      return {
        title: 'FACILITY AT CAPACITY',
        lines: [
          'The facility asked for fewer status checks.',
          `Next check in about ${waitText((state.delayMs ?? POLLING.intervalMs) / 1000)}.`,
        ],
      };
    }
    if (state.slowdown === 'connection') {
      return {
        title: 'CONNECTION UNSTABLE',
        lines: [
          'The last status check got no usable answer.',
          `Next check in about ${waitText((state.delayMs ?? POLLING.intervalMs) / 1000)}.`,
        ],
      };
    }
    return {
      title: 'EXAMINATION RUNNING',
      lines: ['The facility is still running this Examination. Its status is checked every 1.5 s.'],
    };
  }
  switch (state.stopReason) {
    case 'MAX_DURATION':
      return {
        title: 'STATUS CHECKS STOPPED',
        lines: [
          `The Examination was still running after ${POLLING.maxMs / 1000} s of status checks.`,
          'Reload the page later to see its result.',
        ],
      };
    case 'NOT_FOUND':
      return {
        title: 'STATUS CHECKS STOPPED',
        lines: ['This Examination is no longer recorded for this session.'],
      };
    case 'FAILED':
      return {
        title: 'STATUS CHECKS STOPPED',
        lines: ['The facility gave an answer that could not be read. Reload the page to retry.'],
      };
    default:
      return null;
  }
}
