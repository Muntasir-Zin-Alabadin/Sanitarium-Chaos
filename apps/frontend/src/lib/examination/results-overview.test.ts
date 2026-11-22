import { autopsyView, verificationView } from '@/lib/care/__fixtures__/care';
import { completedView } from './__fixtures__/examination';
import { NO_PRIMARY_SENTENCE, rejectionLineText, resultsOverview } from './results-overview';

const base = completedView();
const [primaryFinding, rejection] = base.findings as [
  (typeof base.findings)[0],
  (typeof base.findings)[0],
];
const otherWeakness = { ...rejection, failureClass: 'IMPROPER_VALIDATION' as const };

describe('resultsOverview grouping', () => {
  it('groups primary, other weaknesses and valid rejections; Baseline_Test is not counted', () => {
    const model = resultsOverview(base, 0);
    expect(model.primary?.finding.id).toBe(primaryFinding.id);
    expect(model.primary?.testName).toBe('Negative amount');
    expect(model.primary?.statusText).toBe('500');
    expect(model.primary?.stackTrace).toContain('LedgerService.transfer');
    expect(model.others).toEqual([]);
    // The baseline (200) is excluded: only the one adversarial VALID_REJECTION counts.
    expect(model.rejections.map((r) => r.testName)).toEqual(['Missing amount']);
  });

  it('builds the label line from recorded data', () => {
    const { labels } = resultsOverview(base, 0);
    expect(labels.sourceLabel).toBe('DETERMINISTIC FALLBACK');
    expect(labels.fallbackReasonText).toBe('not configured');
    expect(labels.modeLabels).toEqual(['CONTROLLED IN-PROCESS SIMULATION']);
    expect(labels.notExecutedText).toBe('1 NOT EXECUTED');
    expect(labels.stopped).toBeNull();
    expect(labels.baselineFailed).toBe(false);
    expect(labels.beforeReset).toBe(false);
    expect(resultsOverview(base, 1).labels.beforeReset).toBe(true);
  });

  it('one label per distinct recorded mode', () => {
    const results = base.results.map((r, i) =>
      i === 0 ? { ...r, meta: { ...r.meta, executionMode: 'IN_PROCESS_HTTP_INJECTION' } } : r,
    );
    const { labels } = resultsOverview(completedView({ results }), 0);
    expect(labels.modeLabels).toEqual([
      'CONTROLLED IN-PROCESS SIMULATION',
      'IN-PROCESS HTTP INJECTION (NO NETWORK)',
    ]);
  });

  it('interrupted and baseline-failed status labels', () => {
    const stopped = resultsOverview(completedView({ status: 'INTERRUPTED' }), 0).labels.stopped;
    expect(stopped?.title).toBe('EXAMINATION INTERRUPTED');
    expect(stopped?.completed).toBe(2);
    expect(stopped?.notExecuted).toBe(1);
    const aborted = resultsOverview(completedView({ status: 'ABORTED_TIMEOUT' }), 0).labels;
    expect(aborted.stopped?.title).toBe('EXAMINATION ABORTED: TIME LIMIT EXCEEDED');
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
    const model = resultsOverview(failed, 0);
    expect(model.labels.baselineFailed).toBe(true);
    expect(model.labels.sourceLabel).toBeNull();
    expect(model.labels.notExecutedText).toBeNull();
    expect(model.primary).toBeNull();
    expect(model.rejections).toEqual([]);
  });

  it('NOT COVERED only once an Autopsy or Verify Cure attempt exists for the primary', () => {
    const view = completedView({ findings: [primaryFinding, otherWeakness] });
    expect(resultsOverview(view, 0).others.map((c) => c.notCovered)).toEqual([false]);
    const withAutopsy = resultsOverview(view, 0, {
      [primaryFinding.id]: { autopsy: autopsyView(), verifications: [], notCovered: null },
    });
    expect(withAutopsy.others.map((c) => c.notCovered)).toEqual([true]);
    expect(withAutopsy.primary?.autopsy).not.toBeNull();
    const withAttempt = resultsOverview(view, 0, {
      [primaryFinding.id]: {
        autopsy: null,
        verifications: [verificationView('FAIL')],
        notCovered: null,
      },
    });
    expect(withAttempt.others.map((c) => c.notCovered)).toEqual([true]);
    expect(withAttempt.rejections).toEqual([]);
  });

  it('no primary finding: no chart; the sentence is fixed', () => {
    const view = completedView({ findings: [{ ...primaryFinding, isPrimary: false }, rejection] });
    const model = resultsOverview(view, 0);
    expect(model.primary).toBeNull();
    expect(model.others.map((c) => c.testName)).toEqual(['Negative amount']);
    expect(NO_PRIMARY_SENTENCE).toBe('The tested payloads did not reproduce the primary weakness.');
  });

  it('rejection line text: singular, plural, omitted at zero', () => {
    expect(rejectionLineText(0)).toBeNull();
    expect(rejectionLineText(1)).toBe('1 test rejected correctly');
    expect(rejectionLineText(4)).toBe('4 tests rejected correctly');
  });
});
