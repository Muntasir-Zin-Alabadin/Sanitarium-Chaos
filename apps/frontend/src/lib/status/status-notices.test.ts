import { RESET_ALREADY_INITIAL_NOTICE } from '@/lib/care/view-model';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { MEMORY_ONLY_NOTICE } from '@/lib/session/token-store';
import { EMPTY_EXAMINATION_ENTRY, EMPTY_TREATMENT_OP } from '@/state/store';
import { statusNotices, upsertNotice, type StatusNotice } from './status-notices';

const none = {
  persistence: 'localStorage' as const,
  previousExpired: false,
  examination: null,
  treatmentOp: null,
};

describe('Status_Area notices', () => {
  it('a new notice of the same kind replaces the old one in place', () => {
    const a: StatusNotice = { kind: 'CAPACITY', severity: 'WARNING', text: 'old capacity' };
    const b: StatusNotice = { kind: 'SESSION_EXPIRED', severity: 'NOTICE', text: 'expired' };
    const c: StatusNotice = { kind: 'CAPACITY', severity: 'WARNING', text: 'new capacity' };
    const list = upsertNotice(upsertNotice(upsertNotice([], a), b), c);
    expect(list.map((n) => n.text)).toEqual(['new capacity', 'expired']);
  });

  it('no notice when nothing is active', () => {
    expect(statusNotices(none)).toEqual([]);
  });

  it('lists every active mandatory notice in full, one per kind', () => {
    const view = completedView({ status: 'INTERRUPTED' });
    const notices = statusNotices({
      persistence: 'memory',
      previousExpired: true,
      examination: {
        ...EMPTY_EXAMINATION_ENTRY,
        view,
        limit: {
          kind: 'CAPACITY',
          limitName: 'examination_slots',
          retryAfterSeconds: 30,
          retryAtMs: 5,
        },
        poll: {
          examinationId: view.id,
          runId: 'r',
          state: {
            phase: 'STOPPED',
            startedAtMs: 0,
            nextPollAtMs: null,
            delayMs: null,
            backoffStep: 0,
            slowdown: null,
            polls: 100,
            stopReason: 'MAX_DURATION',
            lastStatus: 'RUNNING',
          },
        },
      },
      treatmentOp: { ...EMPTY_TREATMENT_OP, notice: RESET_ALREADY_INITIAL_NOTICE },
    });
    expect(notices.map((n) => n.kind)).toEqual([
      'STORAGE_FALLBACK',
      'SESSION_EXPIRED',
      'CAPACITY',
      'EXAMINATION_STATUS',
      'POLLING_STOPPED',
      'RESET_ALREADY_INITIAL',
    ]);
    const text = (kind: string) => notices.find((n) => n.kind === kind)?.text;
    expect(text('STORAGE_FALLBACK')).toBe(MEMORY_ONLY_NOTICE);
    expect(text('SESSION_EXPIRED')).toBe('Your previous session expired');
    expect(text('CAPACITY')).toContain('Every examination slot of the facility is in use.');
    expect(notices.find((n) => n.kind === 'CAPACITY')?.retry?.retryAtMs).toBe(5);
    expect(text('EXAMINATION_STATUS')).toMatch(
      /^EXAMINATION INTERRUPTED: 2 completed, 1 not executed\. .+/,
    );
    expect(notices.find((n) => n.kind === 'EXAMINATION_STATUS')?.retry?.label).toBe(
      'Start a new Examination',
    );
    expect(text('POLLING_STOPPED')).toContain('STATUS CHECKS STOPPED');
    expect(notices.find((n) => n.kind === 'EXAMINATION_STATUS')?.severity).toBe('ERROR');
  });

  it('the Session creation capacity notice has no retry key (the gate retries itself)', () => {
    const [notice] = statusNotices({ ...none, admissionCapacityWaitMs: 1_000 });
    expect(notice?.kind).toBe('CAPACITY');
    expect(notice?.text).toContain('starts in about 1 second.');
    expect(notice?.retry).toBeUndefined();
  });

  it('quota and request-rate limits are their own kinds', () => {
    const entry = (kind: 'QUOTA' | 'RATE') => ({
      ...EMPTY_EXAMINATION_ENTRY,
      limit: { kind, retryAfterSeconds: 60, retryAtMs: 0 },
    });
    expect(statusNotices({ ...none, examination: entry('QUOTA') })[0]?.kind).toBe(
      'EXECUTION_QUOTA',
    );
    expect(statusNotices({ ...none, examination: entry('RATE') })[0]?.kind).toBe('REQUEST_RATE');
  });
});
