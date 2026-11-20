import {
  labelForExecutionMode,
  labelForGenSource,
  type ExaminationView,
  type ExecutionResult,
  type ExpectedBaseline,
  type ExpectedOutcome,
  type FailureClass,
  type FallbackReason,
  type FindingView,
  type GenerationSource,
  type TestCategory,
  type TreatmentView,
  type VerificationView,
} from '@sanitarium/contracts';

// Pure view-model functions for the Examination panel, the results view, the findings
// list and the telemetry status line (design 4.3.3, 4.3.4). Every value shown comes from
// the recorded ExaminationView; nothing is inferred from configuration (Req 29, 37).

export type Tone = 'healthy' | 'adverse' | 'flatline';

export interface ClassDisplay {
  /** Exact chip text. */
  text: string;
  /** Decorative glyph shown next to the text (never the only cue, Req 28.2). */
  icon: string;
  tone: Tone;
}

/** Class chips: icon plus text plus color (Req 28.2); crash wording per Req 14.7. */
export const FAILURE_CLASS_DISPLAY: Readonly<Record<FailureClass, ClassDisplay>> = {
  VALID_REJECTION: { text: 'VALID REJECTION', icon: '✓', tone: 'healthy' },
  UNEXPECTED_CRASH: { text: 'UNHANDLED SERVER ERROR OBSERVED', icon: '✕', tone: 'flatline' },
  IMPROPER_VALIDATION: { text: 'IMPROPER VALIDATION', icon: '!', tone: 'adverse' },
  SUSPICIOUS_ACCEPTANCE: { text: 'SUSPICIOUS ACCEPTANCE', icon: '?', tone: 'adverse' },
  POTENTIAL_SECURITY_ISSUE: { text: 'POTENTIAL SECURITY ISSUE', icon: '▲', tone: 'adverse' },
};

/** Fallback reason categories as plain names (Req 9.8). */
export const FALLBACK_REASON_TEXT: Readonly<Record<FallbackReason, string>> = {
  TIMEOUT: 'timeout',
  INVALID_OUTPUT: 'invalid output',
  RATE_LIMIT: 'rate limit',
  NOT_CONFIGURED: 'not configured',
  TIME_BUDGET: 'time budget',
  PROVIDER_ERROR: 'provider error',
};

export const NOT_EXECUTED_LABEL = 'NOT EXECUTED';
export const INTERRUPTED_NOTICE = 'EXAMINATION INTERRUPTED';
export const ABORTED_NOTICE = 'EXAMINATION ABORTED: TIME LIMIT EXCEEDED';

/** Badge text of a whole test set; MIXED names both sources. */
export function generationSourceLabel(source: GenerationSource): string {
  if (source === 'MIXED') {
    return `${labelForGenSource('AI_GENERATED')} + ${labelForGenSource('DETERMINISTIC_FALLBACK')}`;
  }
  return labelForGenSource(source);
}

export function categoryText(category: TestCategory): string {
  return category.replaceAll('_', ' ');
}

export function expectedOutcomeText(expected: ExpectedOutcome): string {
  return expected.kind === 'REJECT_CLIENT_ERROR'
    ? `Client error (${expected.statusMin} to ${expected.statusMax})`
    : 'No server error (below 500)';
}

export function expectedBaselineText(expected: ExpectedBaseline | undefined): string {
  return expected === undefined ? 'Expected baseline' : `Status ${expected.status}`;
}

const LATENCY_UNDER_1 = new Intl.NumberFormat('en-US', {
  maximumSignificantDigits: 2,
  useGrouping: false,
});
const LATENCY_UP_TO_100 = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
  useGrouping: false,
});
const LATENCY_WHOLE = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0,
  useGrouping: false,
});

/** Appended to the latency of a result recorded as DIRECT_SERVICE_INVOCATION. */
export const IN_PROCESS_SUFFIX = ' (in-process)';

/**
 * The recorded latency as measured, never padded with delay (ideas backlog, user-approved
 * 2026-11-21). Below 1 ms: 2 significant digits ("0.042 ms"), so a measured value is never
 * shown as "0 ms"; only an exact 0 is. 1 to 100 ms: one decimal at most; above: whole ms.
 * A result recorded as DIRECT_SERVICE_INVOCATION gets " (in-process)".
 */
export function latencyText(ms: number, executionMode?: unknown): string {
  let value: string;
  if (!(ms > 0)) value = '0';
  else if (ms < 1) value = LATENCY_UNDER_1.format(ms);
  else if (ms <= 100) value = LATENCY_UP_TO_100.format(ms);
  else value = LATENCY_WHOLE.format(ms);
  const suffix = executionMode === 'DIRECT_SERVICE_INVOCATION' ? IN_PROCESS_SUFFIX : '';
  return `${value} ms${suffix}`;
}

export interface ResultRow {
  key: string;
  kind: 'BASELINE' | 'ADVERSARIAL';
  name: string;
  category: string;
  /** "AI GENERATED" / "DETERMINISTIC FALLBACK"; empty for the Baseline_Test. */
  sourceLabel: string;
  expectedText: string;
  executed: boolean;
  /** Status code, or "NOT EXECUTED" for a planned test that did not run. */
  statusText: string;
  /** Null for the baseline and for not-executed rows (Req 38.18: no class shown). */
  classDisplay: ClassDisplay | null;
  isPrimary: boolean;
  latencyText: string;
  /** From `labelForExecutionMode` of the recorded mode; empty when nothing ran. */
  modeLabel: string;
  flatline: boolean;
  /** Untrusted text, rendered only as text nodes. */
  body: string | null;
  bodyTruncated: boolean;
  stackTrace: string | null;
  aiNote: string | null;
}

function executedFields(result: ExecutionResult) {
  return {
    executed: true,
    statusText: String(result.status),
    latencyText: latencyText(result.latencyMs, result.meta.executionMode),
    modeLabel: labelForExecutionMode(result.meta.executionMode),
    flatline: result.flatline,
    body: result.body,
    bodyTruncated: result.bodyTruncated,
    stackTrace: result.stackTrace,
  };
}

/** Baseline row first, then every planned TestCase by ordinal (executed or not). */
export function resultRows(
  view: ExaminationView,
  expectedBaseline?: ExpectedBaseline,
): ResultRow[] {
  const rows: ResultRow[] = [];
  if (view.baseline !== undefined) {
    rows.push({
      key: view.baseline.id,
      kind: 'BASELINE',
      name: 'Baseline test',
      category: 'BASELINE',
      sourceLabel: '',
      expectedText: expectedBaselineText(expectedBaseline),
      classDisplay: null,
      isPrimary: false,
      aiNote: null,
      ...executedFields(view.baseline),
    });
  }
  const resultByTest = new Map<string, ExecutionResult>();
  for (const result of view.results) {
    if (result.testCaseId !== null) resultByTest.set(result.testCaseId, result);
  }
  const findingByTest = new Map<string, FindingView>();
  for (const finding of view.findings) findingByTest.set(finding.testCaseId, finding);

  const testCases = [...view.testCases].sort((a, b) => a.ordinal - b.ordinal);
  for (const testCase of testCases) {
    const result = resultByTest.get(testCase.id);
    const finding = findingByTest.get(testCase.id);
    const common = {
      key: testCase.id,
      kind: 'ADVERSARIAL' as const,
      name: testCase.name,
      category: categoryText(testCase.category),
      sourceLabel: labelForGenSource(testCase.source),
      expectedText: expectedOutcomeText(testCase.expectedOutcome),
      aiNote: testCase.aiNote ?? null,
    };
    if (result === undefined) {
      rows.push({
        ...common,
        executed: false,
        statusText: NOT_EXECUTED_LABEL,
        classDisplay: null,
        isPrimary: false,
        latencyText: '',
        modeLabel: '',
        flatline: false,
        body: null,
        bodyTruncated: false,
        stackTrace: null,
      });
      continue;
    }
    rows.push({
      ...common,
      ...executedFields(result),
      classDisplay: finding === undefined ? null : FAILURE_CLASS_DISPLAY[finding.failureClass],
      isPrimary: finding?.isPrimary ?? false,
    });
  }
  return rows;
}

export interface StoppedNotice {
  title: string;
  completed: number;
  notExecuted: number;
  reason: string;
  /** States that completed results were kept and the rest did not run (Req 38.18). */
  kept: string;
}

/**
 * Plain-text reason from the recorded abort reason (design 3.11 / handoff 3.4 values);
 * unknown values get a generic sentence, and the raw value is never shown.
 */
export function abortReasonText(view: ExaminationView): string {
  if (view.status === 'ABORTED_TIMEOUT') {
    return view.abortReason === 'job_time_limit'
      ? 'The test run reached its time limit (60 s) before every test ran.'
      : 'The Examination reached its time limit (90 s) before every test ran.';
  }
  switch (view.abortReason) {
    case 'internal_error':
      return 'An internal error stopped the Examination before every test ran.';
    case 'lease_lost':
      return 'The facility could no longer confirm the slot held by this Examination, so it stopped the run.';
    case 'lease_expired':
      return 'The facility restarted or lost contact with this Examination, so it was stopped.';
    default:
      return 'The Examination stopped before every test ran.';
  }
}

/** Notice for INTERRUPTED and ABORTED_TIMEOUT (Req 7.8, 38.18); null otherwise. */
export function stoppedNotice(view: ExaminationView): StoppedNotice | null {
  if (view.status !== 'INTERRUPTED' && view.status !== 'ABORTED_TIMEOUT') return null;
  const done = view.executedCount === 1 ? 'result was' : 'results were';
  const rest = view.notExecutedCount === 1 ? 'test was' : 'tests were';
  return {
    title: view.status === 'INTERRUPTED' ? INTERRUPTED_NOTICE : ABORTED_NOTICE,
    completed: view.executedCount,
    notExecuted: view.notExecutedCount,
    reason: abortReasonText(view),
    kept: `The ${view.executedCount} completed ${done} kept below. The other ${view.notExecutedCount} ${rest} not executed (shown as NOT EXECUTED, with no class).`,
  };
}

export type StageState = 'DONE' | 'FAILED' | 'NOT RUN' | 'PARTIAL' | 'PENDING';

export interface Stage {
  name: string;
  state: StageState;
  detail: string;
}

/**
 * Stage list from the recorded view. While the single synchronous request is in flight
 * there is no per-stage progress to show, so every stage is PENDING (no fake progress).
 */
export function stageList(view: ExaminationView | null, pending: boolean): Stage[] {
  if (pending || view === null) {
    const detail = pending ? 'In progress' : 'Not started';
    return ['Baseline', 'Test generation', 'Execution', 'Classification'].map((name) => ({
      name,
      state: 'PENDING' as const,
      detail,
    }));
  }
  if (view.status === 'RUNNING') return runningStages(view);
  const baselineFailed = view.status === 'BASELINE_FAILED';
  const baseline: Stage =
    view.baseline === undefined
      ? { name: 'Baseline', state: 'PENDING', detail: 'Not recorded' }
      : baselineFailed
        ? {
            name: 'Baseline',
            state: 'FAILED',
            detail: `Status ${view.baseline.status} did not match the expected baseline`,
          }
        : {
            name: 'Baseline',
            state: 'DONE',
            detail: `Status ${view.baseline.status} matched the expected baseline`,
          };
  const generation: Stage =
    view.generation === undefined
      ? { name: 'Test generation', state: 'NOT RUN', detail: 'Not run' }
      : {
          name: 'Test generation',
          state: 'DONE',
          detail: `${view.plannedCount} tests planned, ${generationSourceLabel(view.generation.source)}`,
        };
  const execution: Stage =
    view.generation === undefined
      ? { name: 'Execution', state: 'NOT RUN', detail: 'Not run' }
      : {
          name: 'Execution',
          state: view.notExecutedCount > 0 ? 'PARTIAL' : 'DONE',
          detail: `${view.executedCount} executed, ${view.notExecutedCount} not executed`,
        };
  const classification: Stage =
    view.generation === undefined
      ? { name: 'Classification', state: 'NOT RUN', detail: 'Not run' }
      : {
          name: 'Classification',
          state: 'DONE',
          detail: `${view.findings.length} findings recorded`,
        };
  return [baseline, generation, execution, classification];
}

/** A RUNNING snapshot (202 or a status check): recorded parts DONE, the rest PENDING. */
function runningStages(view: ExaminationView): Stage[] {
  const running = 'In progress';
  const baseline: Stage =
    view.baseline === undefined
      ? { name: 'Baseline', state: 'PENDING', detail: running }
      : { name: 'Baseline', state: 'DONE', detail: `Status ${view.baseline.status} recorded` };
  if (view.generation === undefined) {
    return [
      baseline,
      ...['Test generation', 'Execution', 'Classification'].map((name) => ({
        name,
        state: 'PENDING' as const,
        detail: running,
      })),
    ];
  }
  return [
    baseline,
    {
      name: 'Test generation',
      state: 'DONE',
      detail: `${view.plannedCount} tests planned, ${generationSourceLabel(view.generation.source)}`,
    },
    {
      name: 'Execution',
      state: 'PENDING',
      detail: `${view.executedCount} of ${view.plannedCount} executed so far`,
    },
    { name: 'Classification', state: 'PENDING', detail: running },
  ];
}

export const TELEMETRY_TEXT = {
  IDLE: 'NO TELEMETRY RECORDED',
  RESET: 'RESET, NO NEW TELEMETRY',
  RECOVERED: 'CURE VERIFIED FOR THE TESTED PAYLOAD',
  FLATLINE: 'FLATLINE RECORDED',
  ADVERSE: 'ANOMALIES RECORDED',
  STABLE: 'NO ANOMALIES IN LAST EXAMINATION',
} as const;

export type TelemetryState = keyof typeof TELEMETRY_TEXT;

/**
 * RECOVERED (design 4.3.4 row 2): the latest Verify Cure attempt is PASS, it is newer than
 * every recorded flatline (Examination results and Verify Cure replays), and the
 * Treatment_State has not changed since it ran (same version and reset epoch).
 */
function recovered(
  treatment: Pick<TreatmentView, 'version' | 'resetEpoch'>,
  results: readonly ExecutionResult[],
  verifications: readonly VerificationView[],
): boolean {
  let latest: VerificationView | null = null;
  for (const attempt of verifications) {
    if (latest === null || Date.parse(attempt.createdAt) >= Date.parse(latest.createdAt)) {
      latest = attempt;
    }
  }
  if (latest === null || latest.result !== 'PASS') return false;
  if (
    latest.treatmentSnapshot.version !== treatment.version ||
    latest.treatmentSnapshot.resetEpoch !== treatment.resetEpoch
  ) {
    return false;
  }
  const flatlines = [
    ...results.filter((r) => r.flatline),
    ...verifications.map((v) => v.after.replay).filter((r) => r.flatline),
  ];
  const at = Date.parse(latest.createdAt);
  return flatlines.every((r) => Date.parse(r.createdAt) < at);
}

/**
 * Plain telemetry status line from recorded results and Verify Cure attempts only
 * (design 4.3.4 order). `verifications` are the attempts of this Examination's findings.
 * The large EKG replaces this line later.
 */
export function telemetryState(
  treatment: Pick<TreatmentView, 'version' | 'resetEpoch'>,
  view: ExaminationView | null,
  verifications: readonly VerificationView[] = [],
): TelemetryState {
  if (view === null) return 'IDLE';
  const results = view.baseline === undefined ? view.results : [view.baseline, ...view.results];
  if (results.length === 0) return 'IDLE';
  const resultsAfterReset = verifications.some(
    (v) => v.treatmentSnapshot.resetEpoch >= treatment.resetEpoch,
  );
  if (treatment.resetEpoch > view.resetEpoch && !resultsAfterReset) return 'RESET';
  if (recovered(treatment, results, verifications)) return 'RECOVERED';
  // A treatment applied after the flatline makes that flatline stale (treatment is newer).
  if (results.some((r) => r.flatline && r.meta.treatmentVersion >= treatment.version)) {
    return 'FLATLINE';
  }
  if (view.findings.some((f) => f.failureClass !== 'VALID_REJECTION')) return 'ADVERSE';
  return 'STABLE';
}

/** Message for the single polite live region when an Examination view arrives. */
export function examinationAnnouncement(view: ExaminationView): string {
  const anomalies = view.findings.filter((f) => f.failureClass !== 'VALID_REJECTION').length;
  switch (view.status) {
    case 'RUNNING':
      return 'Examination running';
    case 'BASELINE_FAILED':
      return 'Examination stopped: the baseline did not match';
    case 'INTERRUPTED':
      return `${INTERRUPTED_NOTICE}. ${view.executedCount} completed, ${view.notExecutedCount} not executed`;
    case 'ABORTED_TIMEOUT':
      return `${ABORTED_NOTICE}. ${view.executedCount} completed, ${view.notExecutedCount} not executed`;
    case 'COMPLETED': {
      const flatline = view.results.some((r) => r.flatline) ? ' Flatline recorded.' : '';
      const noun = anomalies === 1 ? 'anomaly' : 'anomalies';
      return `Examination completed: ${anomalies} ${noun} in ${view.executedCount} tests.${flatline}`;
    }
  }
}
