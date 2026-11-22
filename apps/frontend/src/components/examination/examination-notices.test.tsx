import { StatusAreaView } from '@/components/status/StatusArea';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import type { LimitNotice } from '@/lib/examination/notices';
import { startPolling } from '@/lib/examination/polling';
import { statusNotices } from '@/lib/status/status-notices';
import { EMPTY_EXAMINATION_ENTRY, type ExaminationEntry } from '@/state/store';
import { renderMarkup, unescapeHtmlText } from './__fixtures__/static-markup';
import { ExaminationPanel } from './ExaminationPanel';
import { LimitNoticeView } from './ExaminationNotices';
import { ExecutionResultsView } from './ExecutionResultsView';

// Static-markup tests of the interruption, capacity, re-send and polling notices (task 3.14).
// Since task 5.19 the limit, stopped-polling and interrupted/aborted notices are listed in
// the Status_Area only; the Examination panel keeps the re-send and running-poll notices.

const noop = () => undefined;
const panel = (entry: Partial<ExaminationEntry>) =>
  unescapeHtmlText(
    renderMarkup(<ExaminationPanel entry={{ ...EMPTY_EXAMINATION_ENTRY, ...entry }} />),
  );
const statusArea = (entry: Partial<ExaminationEntry>) =>
  unescapeHtmlText(
    renderMarkup(
      <StatusAreaView
        notices={statusNotices({
          persistence: 'localStorage',
          previousExpired: false,
          examination: { ...EMPTY_EXAMINATION_ENTRY, ...entry },
          treatmentOp: null,
        })}
        liveMessage=""
        onRetry={noop}
      />,
    ),
  );
const limitNotice = (notice: LimitNotice) =>
  unescapeHtmlText(renderMarkup(<LimitNoticeView notice={notice} onRetry={noop} />));
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('interrupted and aborted notices (Req 7.8, 38.18)', () => {
  it('shows EXAMINATION INTERRUPTED with counts, a plain reason, kept results and a new start', () => {
    const entry = { view: completedView({ status: 'INTERRUPTED', abortReason: 'lease_expired' }) };
    const html = statusArea(entry);
    expect(html).toContain('EXAMINATION INTERRUPTED');
    expect(html).toContain('2 completed, 1 not executed.');
    expect(html).toContain('The facility restarted or lost contact with this Examination');
    expect(html).toContain(
      'The 2 completed results were kept below. The other 1 test was not executed',
    );
    expect(html).toContain('Start a new Examination');
    expect(html).not.toContain('lease_expired');
    // No duplicate in the Examination panel.
    expect(panel(entry)).not.toContain('EXAMINATION INTERRUPTED');
  });

  it('shows EXAMINATION ABORTED: TIME LIMIT EXCEEDED for ABORTED_TIMEOUT', () => {
    const html = statusArea({
      view: completedView({ status: 'ABORTED_TIMEOUT', abortReason: 'time_limit' }),
    });
    expect(html).toContain('EXAMINATION ABORTED: TIME LIMIT EXCEEDED');
    expect(html).toContain('time limit (90 s)');
    expect(html).not.toContain('EXAMINATION INTERRUPTED');
  });

  it('keeps the completed results and shows NOT EXECUTED rows without a class', () => {
    const view = completedView({ status: 'INTERRUPTED' });
    const html = unescapeHtmlText(renderMarkup(<ExecutionResultsView view={view} />));
    expect(count(html, 'NOT EXECUTED')).toBeGreaterThanOrEqual(1);
    // One chip per finding (two executed tests); the not-executed row has none.
    expect(count(html, 'data-testid="class-chip"')).toBe(view.findings.length);
  });
});

describe('capacity, re-send and polling notices', () => {
  const capacity: LimitNotice = {
    kind: 'CAPACITY',
    limitName: 'examination_slots',
    retryAfterSeconds: 30,
    retryAtMs: Date.now() + 30_000,
  };

  it('shows the themed capacity notice with a retry that waits for Retry-After', () => {
    const html = limitNotice(capacity);
    expect(html).toContain('FACILITY AT CAPACITY');
    expect(html).toContain('Every examination slot of the facility is in use.');
    expect(html).toContain('A retry is available in about 30 s.');
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="limit-retry"/);
    expect(html).toContain('Retry Examination (waiting)');
  });

  it('lists the capacity notice in the Status_Area only', () => {
    const area = statusArea({ limit: capacity });
    expect(area).toContain('Every examination slot of the facility is in use.');
    expect(area).toMatch(/<button[^>]*disabled[^>]*data-testid="status-retry"/);
    expect(panel({ limit: capacity })).not.toContain('FACILITY AT CAPACITY');
  });

  it('shows the quota remaining and reset time', () => {
    const html = limitNotice({
      kind: 'QUOTA',
      limitName: 'session_execution_quota',
      retryAfterSeconds: 120,
      retryAtMs: Date.now() + 120_000,
      remaining: 5,
      resetsAt: '2026-11-22T10:00:00.000Z',
    });
    expect(html).toContain('EXECUTION QUOTA USED UP');
    expect(html).toContain('Executions left in this session: 5.');
    expect(html).toContain('The quota resets at ');
  });

  it('shows the re-send notice and EXAMINATION IN PROGRESS while it runs', () => {
    const html = panel({ pending: true, resend: { attempt: 1, delayMs: 1500 } });
    expect(html).toContain('CONNECTION LOST');
    expect(html).toContain('The same request is sent again in about 2 s (re-send 1)');
    expect(html).toContain('EXAMINATION IN PROGRESS');
  });

  it('shows the running and slowed polling notices', () => {
    const view = completedView({ status: 'RUNNING' });
    const poll = { examinationId: view.id, runId: 'r', state: startPolling('RUNNING', 0) };
    const running = panel({ view, poll });
    expect(running).toContain('EXAMINATION RUNNING');
    expect(running).toContain('Its status is checked every 1.5 s.');
    expect(running).toContain('EXAMINATION IN PROGRESS');
    const slowed = panel({
      view,
      poll: { ...poll, state: { ...poll.state, slowdown: 'capacity', delayMs: 12_000 } },
    });
    expect(slowed).toContain('FACILITY AT CAPACITY');
    expect(slowed).toContain('Next check in about 12 s.');
  });

  it('adds no live region of its own and never says "real"', () => {
    const html = panel({
      view: completedView({ status: 'INTERRUPTED' }),
      limit: { kind: 'RATE', retryAfterSeconds: 10, retryAtMs: Date.now() + 10_000 },
      resend: { attempt: 2, delayMs: 3000 },
    });
    expect(html).not.toContain('aria-live');
    expect(html).not.toMatch(/\breal\b/i);
  });
});
