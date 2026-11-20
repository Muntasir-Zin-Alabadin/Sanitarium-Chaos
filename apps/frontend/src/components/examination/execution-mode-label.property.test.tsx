import fc from 'fast-check';
import { labelForExecutionMode, type ExaminationView } from '@sanitarium/contracts';
import { completedView } from '@/lib/examination/__fixtures__/examination';
import { resultRows } from '@/lib/examination/view-model';
import { renderMarkup, unescapeHtmlText } from './__fixtures__/static-markup';
import { ExecutionResultsView } from './ExecutionResultsView';

// Oracle: the label table of Req 37.3 and 37.4, restated as literals (not imported).
const ORACLE_LABELS: ReadonlyMap<string, string> = new Map([
  ['DIRECT_SERVICE_INVOCATION', 'CONTROLLED IN-PROCESS SIMULATION'],
  ['IN_PROCESS_HTTP_INJECTION', 'IN-PROCESS HTTP INJECTION (NO NETWORK)'],
  ['EXTERNAL_HTTP', 'EXTERNAL HTTP REQUEST'],
]);
const ORACLE_UNKNOWN = 'EXECUTION MODE UNKNOWN';

const MISSING = Symbol('missing');
type Mode = unknown;

function oracleLabel(mode: Mode): string {
  return typeof mode === 'string' ? (ORACLE_LABELS.get(mode) ?? ORACLE_UNKNOWN) : ORACLE_UNKNOWN;
}

/** Recorded mode: the known values, near misses, prototype keys, labels, junk, or missing. */
const modeArb: fc.Arbitrary<Mode> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...ORACLE_LABELS.keys()) },
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      '',
      'direct_service_invocation',
      ' DIRECT_SERVICE_INVOCATION',
      'DIRECT_SERVICE_INVOCATION\n',
      'EXTERNAL_HTTP ',
      'DEMO_LAB',
      'EXTERNAL',
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
      'CONTROLLED IN-PROCESS SIMULATION',
      'EXECUTION MODE UNKNOWN',
    ),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 30 }) },
  {
    weight: 2,
    arbitrary: fc.constantFrom<Mode>(
      MISSING,
      undefined,
      null,
      0,
      true,
      ['DIRECT_SERVICE_INVOCATION'],
      { toString: () => 'EXTERNAL_HTTP' },
    ),
  },
);

/** Every other field of a result, varied independently of the mode. */
const otherFieldsArb = fc.record({
  status: fc.integer({ min: 100, max: 599 }),
  flatline: fc.boolean(),
  latencyMs: fc.double({ min: 0, max: 5000, noNaN: true }),
  executorKind: fc.constantFrom('DEMO_LAB', 'EXTERNAL_HTTP', 'IN_PROCESS', 'UNKNOWN'),
  treatmentState: fc.constantFrom('VULNERABLE', 'TREATED'),
  treatmentVersion: fc.nat({ max: 50 }),
  matchedVulnerabilityId: fc.option(fc.constantFrom('ledger-negative-amount', 'x'), {
    nil: null,
  }),
  body: fc.string({ maxLength: 40 }),
  // Extra fields that look like a label or a simulation claim; the label must ignore them.
  decoyLabel: fc.option(
    fc.constantFrom('CONTROLLED IN-PROCESS SIMULATION', 'EXTERNAL HTTP REQUEST', 'EXECUTION MODE'),
    { nil: undefined },
  ),
});

const resultArb = fc.record({ mode: modeArb, other: otherFieldsArb });

/** Configuration that a label must not read. */
const configArb = fc.record({
  EXTERNAL_TESTING_ENABLED: fc.option(fc.constantFrom('true', 'false', '1'), { nil: undefined }),
  EXECUTION_MODE: fc.option(fc.constantFrom(...ORACLE_LABELS.keys()), { nil: undefined }),
});

type ResultCase = {
  mode: Mode;
  other: typeof otherFieldsArb extends fc.Arbitrary<infer T> ? T : never;
};

function applyResult(target: Record<string, unknown>, { mode, other }: ResultCase): void {
  const meta = target.meta as Record<string, unknown>;
  if (mode === MISSING) delete meta.executionMode;
  else meta.executionMode = mode;
  meta.executorKind = other.executorKind;
  meta.treatmentState = other.treatmentState;
  meta.treatmentVersion = other.treatmentVersion;
  meta.matchedVulnerabilityId = other.matchedVulnerabilityId;
  if (other.decoyLabel !== undefined) {
    meta.label = other.decoyLabel;
    target.executionModeLabel = other.decoyLabel;
  }
  target.status = other.status;
  target.flatline = other.flatline;
  target.latencyMs = other.latencyMs;
  target.body = other.body;
}

const MODE_CELL = /<td[^>]*data-testid="result-mode"[^>]*>([^<]*)<\/td>/g;

function withEnv<T>(config: Record<string, string | undefined>, run: () => T): T {
  const saved = new Map(Object.keys(config).map((k) => [k, process.env[k]]));
  try {
    for (const [k, v] of Object.entries(config)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return run();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// Feature: sanitarium-chaos, Property 15: Labels depend only on the recorded Execution_Mode
// **Validates: Requirements 12.6, 37.3, 37.4**
describe('Property 15: Labels depend only on the recorded Execution_Mode', () => {
  it('labelForExecutionMode, the result rows and the rendered Mode cells follow the recorded mode only', () => {
    fc.assert(
      fc.property(
        fc.option(resultArb, { nil: undefined }), // baseline present or absent
        fc.tuple(
          fc.option(resultArb, { nil: undefined }),
          fc.option(resultArb, { nil: undefined }),
          fc.option(resultArb, { nil: undefined }),
        ), // per planned TestCase: executed with a result, or not executed
        configArb,
        (baselineCase, testCases, config) => {
          withEnv(config, () => {
            const view = structuredClone(completedView()) as unknown as Record<string, unknown>;
            const template = (view.results as Record<string, unknown>[])[0]!;
            const ids = (view.testCases as { id: string; ordinal: number }[])
              .slice()
              .sort((a, b) => a.ordinal - b.ordinal)
              .map((t) => t.id);

            if (baselineCase === undefined) delete view.baseline;
            else applyResult(view.baseline as Record<string, unknown>, baselineCase);

            const results: Record<string, unknown>[] = [];
            const expected: string[] =
              baselineCase === undefined ? [] : [oracleLabel(baselineCase.mode)];
            testCases.forEach((c, i) => {
              if (c === undefined) {
                expected.push(''); // NOT EXECUTED: no mode label
                return;
              }
              const r = structuredClone(template);
              r.id = `d${i}000000-0000-4000-8000-000000000000`;
              r.testCaseId = ids[i];
              applyResult(r, c);
              results.push(r);
              expected.push(oracleLabel(c.mode));
            });
            view.results = results;

            for (const c of [baselineCase, ...testCases]) {
              if (c !== undefined) {
                const arg = c.mode === MISSING ? undefined : c.mode;
                expect(labelForExecutionMode(arg as string)).toBe(oracleLabel(c.mode));
              }
            }

            const typed = view as unknown as ExaminationView;
            const rows = resultRows(typed);
            expect(rows.map((r) => r.modeLabel)).toEqual(expected);

            const markup = renderMarkup(<ExecutionResultsView view={typed} />);
            const rendered = [...markup.matchAll(MODE_CELL)].map((m) => unescapeHtmlText(m[1]!));
            expect(rendered).toEqual(expected);
          });
        },
      ),
      { numRuns: 100 },
    );
  });
});
