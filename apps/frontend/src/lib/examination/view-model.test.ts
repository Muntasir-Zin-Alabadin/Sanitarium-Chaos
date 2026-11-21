import { FailureClass, FallbackReason } from '@sanitarium/contracts';
import { completedView } from './__fixtures__/examination';
import {
  ABORTED_NOTICE,
  FAILURE_CLASS_DISPLAY,
  FALLBACK_REASON_TEXT,
  INTERRUPTED_NOTICE,
  NOT_EXECUTED_LABEL,
  examinationAnnouncement,
  expectedOutcomeText,
  generationSourceLabel,
  latencyText,
  resultRows,
  stageList,
  stoppedNotice,
  telemetryReading,
} from './view-model';

const baseline = { status: 200, contentType: 'application/json', bodyAssertions: [] };
const treatment = { version: 0, resetEpoch: 0 };

describe('resultRows', () => {
  const rows = resultRows(completedView(), baseline);

  it('lists the baseline first, then planned tests by ordinal', () => {
    expect(rows.map((r) => r.name)).toEqual([
      'Baseline test',
      'Negative amount',
      'Missing amount',
      'Oversized note',
    ]);
    expect(rows[0]).toMatchObject({
      kind: 'BASELINE',
      expectedText: 'Status 200',
      classDisplay: null,
    });
  });

  it('labels source, expected outcome, class, latency and mode from the recorded values', () => {
    expect(rows[1]).toMatchObject({
      category: 'NEGATIVE VALUE',
      sourceLabel: 'DETERMINISTIC FALLBACK',
      expectedText: 'Client error (400 to 499)',
      statusText: '500',
      flatline: true,
      isPrimary: true,
      latencyText: '1.6 ms (in-process)',
      modeLabel: 'CONTROLLED IN-PROCESS SIMULATION',
      classDisplay: FAILURE_CLASS_DISPLAY.UNEXPECTED_CRASH,
    });
  });

  it('shows NOT EXECUTED with no class, latency or mode for a planned test that did not run', () => {
    expect(rows[3]).toMatchObject({
      executed: false,
      statusText: NOT_EXECUTED_LABEL,
      classDisplay: null,
      latencyText: '',
      modeLabel: '',
      body: null,
    });
  });

  it('keeps untrusted bodies and stacks as the recorded strings', () => {
    expect(rows[1]?.body).toBe('<img src=x onerror=alert(1)>');
    expect(rows[1]?.stackTrace).toContain('LedgerService.transfer');
  });

  it('labels a missing or unknown mode as EXECUTION MODE UNKNOWN', () => {
    const view = completedView();
    const unknown = { ...view.results[0]!, meta: { ...view.results[0]!.meta, executionMode: 'X' } };
    const row = resultRows({ ...view, results: [unknown as never] })[1];
    expect(row?.modeLabel).toBe('EXECUTION MODE UNKNOWN');
  });
});

describe('latencyText', () => {
  it('shows a measured value below 1 ms with 2 significant digits, never as 0 ms', () => {
    expect(latencyText(0.042)).toBe('0.042 ms');
    expect(latencyText(0.0049)).toBe('0.0049 ms');
    expect(latencyText(0.0456)).toBe('0.046 ms');
    expect(latencyText(0.5)).toBe('0.5 ms');
    expect(latencyText(0)).toBe('0 ms');
  });

  it('shows one decimal from 1 ms to 100 ms and whole ms above 100 ms', () => {
    expect(latencyText(1)).toBe('1 ms');
    expect(latencyText(2.345)).toBe('2.3 ms');
    expect(latencyText(12.66)).toBe('12.7 ms');
    expect(latencyText(100)).toBe('100 ms');
    expect(latencyText(100.6)).toBe('101 ms');
    expect(latencyText(1234.4)).toBe('1234 ms');
  });

  it('appends (in-process) only for a recorded DIRECT_SERVICE_INVOCATION', () => {
    expect(latencyText(0.04, 'DIRECT_SERVICE_INVOCATION')).toBe('0.04 ms (in-process)');
    expect(latencyText(0.04, 'EXTERNAL_HTTP')).toBe('0.04 ms');
    expect(latencyText(0.04, undefined)).toBe('0.04 ms');
    expect(latencyText(0.04, 'direct_service_invocation')).toBe('0.04 ms');
  });

  it('labels the result row from its recorded latency and mode', () => {
    const view = completedView();
    const fast = { ...view.results[0]!, latencyMs: 0.037 };
    expect(resultRows({ ...view, results: [fast] })[1]?.latencyText).toBe('0.037 ms (in-process)');
  });
});

describe('labels', () => {
  it('every class chip has an icon and text, crash wording says unhandled server error', () => {
    for (const cls of FailureClass.options) {
      expect(FAILURE_CLASS_DISPLAY[cls].icon).not.toBe('');
      expect(FAILURE_CLASS_DISPLAY[cls].text).not.toBe('');
    }
    expect(FAILURE_CLASS_DISPLAY.UNEXPECTED_CRASH.text).toBe('UNHANDLED SERVER ERROR OBSERVED');
    expect(FAILURE_CLASS_DISPLAY.POTENTIAL_SECURITY_ISSUE.text).toMatch(/^POTENTIAL /);
  });

  it('names every fallback reason category in plain words', () => {
    expect(FallbackReason.options.map((r) => FALLBACK_REASON_TEXT[r])).toEqual([
      'timeout',
      'invalid output',
      'rate limit',
      'not configured',
      'time budget',
      'provider error',
    ]);
  });

  it('labels generation sources', () => {
    expect(generationSourceLabel('AI_GENERATED')).toBe('AI GENERATED');
    expect(generationSourceLabel('DETERMINISTIC_FALLBACK')).toBe('DETERMINISTIC FALLBACK');
    expect(generationSourceLabel('MIXED')).toBe('AI GENERATED + DETERMINISTIC FALLBACK');
    expect(expectedOutcomeText({ kind: 'NO_SERVER_ERROR' })).toBe('No server error (below 500)');
  });
});

describe('stoppedNotice', () => {
  it('is null for COMPLETED', () => {
    expect(stoppedNotice(completedView())).toBeNull();
  });

  it.each([
    ['INTERRUPTED', INTERRUPTED_NOTICE],
    ['ABORTED_TIMEOUT', ABORTED_NOTICE],
  ])('shows %s with completed and not-executed counts', (status, title) => {
    const notice = stoppedNotice(completedView({ status, abortReason: 'internal_error' }));
    expect(notice).toMatchObject({ title, completed: 2, notExecuted: 1 });
    expect(notice?.reason).not.toContain('internal_error');
    expect(notice?.kept).toBe(
      'The 2 completed results were kept below. The other 1 test was not executed (shown as NOT EXECUTED, with no class).',
    );
  });

  it('gives each recorded abort reason a plain sentence, never the raw value', () => {
    const reason = (status: string, abortReason: string) =>
      stoppedNotice(completedView({ status, abortReason }))?.reason ?? '';
    expect(reason('ABORTED_TIMEOUT', 'time_limit')).toContain('time limit (90 s)');
    expect(reason('ABORTED_TIMEOUT', 'job_time_limit')).toContain(
      'test run reached its time limit (60 s)',
    );
    expect(reason('INTERRUPTED', 'lease_lost')).toContain('could no longer confirm the slot');
    expect(reason('INTERRUPTED', 'lease_expired')).toContain('restarted or lost contact');
    expect(reason('INTERRUPTED', 'something_new')).toBe(
      'The Examination stopped before every test ran.',
    );
  });
});

describe('stageList', () => {
  it('shows only PENDING stages while the request is in flight', () => {
    expect(stageList(null, true).map((s) => s.state)).toEqual([
      'PENDING',
      'PENDING',
      'PENDING',
      'PENDING',
    ]);
  });

  it('shows recorded parts of a RUNNING snapshot as DONE and the rest as PENDING', () => {
    const early = completedView({ status: 'RUNNING', generation: undefined });
    expect(stageList(early, false).map((s) => s.state)).toEqual([
      'DONE',
      'PENDING',
      'PENDING',
      'PENDING',
    ]);
    const later = stageList(completedView({ status: 'RUNNING' }), false);
    expect(later.map((s) => s.state)).toEqual(['DONE', 'DONE', 'PENDING', 'PENDING']);
    expect(later[2]?.detail).toBe('2 of 3 executed so far');
  });

  it('reports recorded stages, partial execution and a failed baseline', () => {
    expect(stageList(completedView(), false).map((s) => s.state)).toEqual([
      'DONE',
      'DONE',
      'PARTIAL',
      'DONE',
    ]);
    const failed = completedView({
      status: 'BASELINE_FAILED',
      generation: undefined,
      plannedCount: 0,
      executedCount: 0,
      notExecutedCount: 0,
      testCases: [],
      results: [],
      findings: [],
    });
    expect(stageList(failed, false).map((s) => s.state)).toEqual([
      'FAILED',
      'NOT RUN',
      'NOT RUN',
      'NOT RUN',
    ]);
  });
});

describe('telemetryReading', () => {
  it('is IDLE with no recorded results', () => {
    expect(telemetryReading(treatment, null).state).toBe('IDLE');
    const empty = completedView({ baseline: undefined, results: [], findings: [] });
    expect(telemetryReading(treatment, empty).state).toBe('IDLE');
  });

  it('is FLATLINE for a recorded flatline under the current treatment version', () => {
    expect(telemetryReading(treatment, completedView()).state).toBe('FLATLINE');
  });

  it('stays FLATLINE after a newer treatment without Verify Cure, and RESET after a reset', () => {
    // Req 29.2 (user decision 2026-11-21): only a newer Verify Cure PASS clears a flatline.
    expect(telemetryReading({ version: 1, resetEpoch: 0 }, completedView()).state).toBe('FLATLINE');
    expect(telemetryReading({ version: 2, resetEpoch: 1 }, completedView())).toMatchObject({
      state: 'IDLE',
      note: 'RESET',
    });
  });

  it('is STABLE when every finding is a valid rejection', () => {
    const view = completedView();
    const calm = {
      ...view,
      results: view.results.map((r) => ({ ...r, flatline: false })),
      findings: view.findings.map((f) => ({ ...f, failureClass: 'VALID_REJECTION' as const })),
    };
    expect(telemetryReading(treatment, calm).state).toBe('STABLE');
  });
});

describe('examinationAnnouncement', () => {
  it('summarizes a completed Examination', () => {
    expect(examinationAnnouncement(completedView())).toBe(
      'Examination completed: 1 anomaly in 2 tests. Flatline recorded.',
    );
  });

  it('names the interrupted notice with counts', () => {
    expect(examinationAnnouncement(completedView({ status: 'INTERRUPTED' }))).toBe(
      'EXAMINATION INTERRUPTED. 2 completed, 1 not executed',
    );
  });
});
