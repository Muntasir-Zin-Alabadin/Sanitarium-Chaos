import {
  labelForExecutionMode,
  labelForGenSource,
  type AutopsyView,
  type ExaminationView,
  type ExecutionResult,
  type FindingView,
  type NotCoveredView,
  type TestCase,
  type VerificationView,
} from '@sanitarium/contracts';
import { isBeforeReset } from '@/lib/care/view-model';
import {
  FAILURE_CLASS_DISPLAY,
  FALLBACK_REASON_TEXT,
  NOT_EXECUTED_LABEL,
  categoryText,
  expectedOutcomeText,
  generationSourceLabel,
  latencyText,
  stoppedNotice,
  discardCountText,
  discardLog,
  type ClassDisplay,
  type DiscardLine,
  type StoppedNotice,
} from './view-model';

// Pure grouping of the latest Examination for the grouped results view (design 4.3.9.3,
// Req 27.24a, 27.24b, 27.25, 27.26): the label line, the primary finding, the other
// non-VALID_REJECTION findings and the VALID_REJECTION count without the Baseline_Test.

export const NO_PRIMARY_SENTENCE = 'The tested payloads did not reproduce the primary weakness.';

/** Recorded care data of one finding (the subset of the store's FindingCareEntry). */
export interface FindingCare {
  readonly autopsy: AutopsyView | null;
  readonly verifications: readonly VerificationView[];
  readonly notCovered: NotCoveredView | null;
}

export interface OverviewLabels {
  /** "DETERMINISTIC FALLBACK", "AI GENERATED" or both; null before test generation ran. */
  sourceLabel: string | null;
  fallbackReasonText: string | null;
  /** "{n} AI ITEMS DISCARDED", or null when no AI item was discarded (Req 8.11, 10.5). */
  discardText: string | null;
  /** One `labelForExecutionMode` label per distinct recorded mode (baseline and results). */
  modeLabels: string[];
  /** INTERRUPTED or ABORTED_TIMEOUT notice with counts (Req 7.8, 38.18). */
  stopped: StoppedNotice | null;
  baselineFailed: boolean;
  /** "{n} NOT EXECUTED", or null at zero. */
  notExecutedText: string | null;
  beforeReset: boolean;
}

export interface PrimaryChart {
  finding: FindingView;
  testName: string;
  category: string;
  sourceLabel: string;
  expectedText: string;
  statusText: string;
  latencyText: string;
  modeLabel: string;
  classDisplay: ClassDisplay;
  /** Untrusted texts, rendered only as text nodes. */
  aiNote: string | null;
  payloadText: string;
  body: string | null;
  stackTrace: string | null;
  autopsy: AutopsyView | null;
  beforeReset: boolean;
}

export interface ShortCard {
  finding: FindingView;
  testName: string;
  /** "AI GENERATED" / "DETERMINISTIC FALLBACK" of the TestCase (Req 8.5). */
  sourceLabel: string;
  statusText: string;
  classDisplay: ClassDisplay;
  /** "NOT COVERED BY THIS TREATMENT" applies (Req 17.1, 18.11). */
  notCovered: boolean;
  beforeReset: boolean;
}

export interface RejectionLine {
  key: string;
  testName: string;
  statusText: string;
}

export interface ResultsOverviewModel {
  labels: OverviewLabels;
  primary: PrimaryChart | null;
  others: ShortCard[];
  /** Executed VALID_REJECTION results of adversarial tests, by ordinal. */
  rejections: RejectionLine[];
  /** Discard log of the AI test items, shown in the detail view. */
  discards: DiscardLine[];
}

const EMPTY_CARE: FindingCare = { autopsy: null, verifications: [], notCovered: null };

/** "1 test rejected correctly", "3 tests rejected correctly"; null at zero (line omitted). */
export function rejectionLineText(count: number): string | null {
  if (count <= 0) return null;
  return `${count} ${count === 1 ? 'test' : 'tests'} rejected correctly`;
}

function distinctModeLabels(view: ExaminationView): string[] {
  const results: ExecutionResult[] = [
    ...(view.baseline === undefined ? [] : [view.baseline]),
    ...view.results,
  ];
  const labels: string[] = [];
  for (const result of results) {
    const label = labelForExecutionMode(result.meta.executionMode);
    if (!labels.includes(label)) labels.push(label);
  }
  return labels;
}

function payloadText(testCase: TestCase | undefined): string {
  if (testCase === undefined) return '';
  return JSON.stringify(testCase.payload, null, 2) ?? '';
}

/**
 * Groups one Examination. `careByFinding` holds recorded Autopsy and Verify Cure data;
 * `currentResetEpoch` is the Patient's current reset epoch.
 */
export function resultsOverview(
  view: ExaminationView,
  currentResetEpoch: number,
  careByFinding: Readonly<Record<string, FindingCare | undefined>> = {},
): ResultsOverviewModel {
  const testById = new Map(view.testCases.map((t) => [t.id, t]));
  const resultById = new Map(view.results.map((r) => [r.id, r]));
  const ordinal = (f: FindingView) => testById.get(f.testCaseId)?.ordinal ?? 0;
  const findings = [...view.findings].sort((a, b) => ordinal(a) - ordinal(b));
  const care = (id: string) => careByFinding[id] ?? EMPTY_CARE;
  const nameOf = (f: FindingView) => testById.get(f.testCaseId)?.name ?? 'Test';
  const statusOf = (f: FindingView) =>
    String(resultById.get(f.resultId)?.status ?? f.actual.status);
  const beforeResetOf = (f: FindingView) => isBeforeReset(f.resetEpoch, currentResetEpoch);
  const sourceOf = (f: FindingView) => {
    const testCase = testById.get(f.testCaseId);
    return testCase === undefined ? '' : labelForGenSource(testCase.source);
  };

  const primaryFinding = findings.find((f) => f.isPrimary) ?? null;
  const primaryCare = primaryFinding === null ? EMPTY_CARE : care(primaryFinding.id);
  const primaryAutopsy = primaryCare.autopsy ?? primaryFinding?.autopsy ?? null;
  // Req 17.1, 18.11: an AutopsyReport or a Verification_Attempt exists for the primary.
  const treatmentDiscussed = primaryAutopsy !== null || primaryCare.verifications.length > 0;

  let primary: PrimaryChart | null = null;
  if (primaryFinding !== null) {
    const testCase = testById.get(primaryFinding.testCaseId);
    const result = resultById.get(primaryFinding.resultId);
    primary = {
      finding: primaryFinding,
      testName: nameOf(primaryFinding),
      category: testCase === undefined ? '' : categoryText(testCase.category),
      sourceLabel: testCase === undefined ? '' : labelForGenSource(testCase.source),
      expectedText: expectedOutcomeText(primaryFinding.expected),
      statusText: statusOf(primaryFinding),
      latencyText:
        result === undefined ? '' : latencyText(result.latencyMs, result.meta.executionMode),
      modeLabel: result === undefined ? '' : labelForExecutionMode(result.meta.executionMode),
      classDisplay: FAILURE_CLASS_DISPLAY[primaryFinding.failureClass],
      aiNote: testCase?.aiNote ?? null,
      payloadText: payloadText(testCase),
      body: result?.body ?? null,
      stackTrace: result?.stackTrace ?? null,
      autopsy: primaryAutopsy,
      beforeReset: beforeResetOf(primaryFinding),
    };
  }

  const others: ShortCard[] = findings
    .filter((f) => !f.isPrimary && f.failureClass !== 'VALID_REJECTION')
    .map((f) => ({
      finding: f,
      testName: nameOf(f),
      sourceLabel: sourceOf(f),
      statusText: statusOf(f),
      classDisplay: FAILURE_CLASS_DISPLAY[f.failureClass],
      notCovered: treatmentDiscussed || care(f.id).notCovered !== null,
      beforeReset: beforeResetOf(f),
    }));

  // Findings exist only for adversarial results, so the Baseline_Test is never counted.
  const rejections: RejectionLine[] = findings
    .filter((f) => f.failureClass === 'VALID_REJECTION' && resultById.has(f.resultId))
    .map((f) => ({ key: f.id, testName: nameOf(f), statusText: statusOf(f) }));

  const generation = view.generation;
  return {
    labels: {
      sourceLabel: generation === undefined ? null : generationSourceLabel(generation.source),
      fallbackReasonText:
        generation?.fallbackReason === undefined
          ? null
          : FALLBACK_REASON_TEXT[generation.fallbackReason],
      discardText: discardCountText(generation?.discards.length ?? 0),
      modeLabels: distinctModeLabels(view),
      stopped: stoppedNotice(view),
      baselineFailed: view.status === 'BASELINE_FAILED',
      notExecutedText:
        view.notExecutedCount > 0 ? `${view.notExecutedCount} ${NOT_EXECUTED_LABEL}` : null,
      beforeReset: isBeforeReset(view.resetEpoch, currentResetEpoch),
    },
    primary,
    others,
    rejections,
    discards: discardLog(generation),
  };
}
