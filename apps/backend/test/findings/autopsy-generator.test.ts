// AutopsyGenerator with the scriptable fake gateway (task 4.9; design 3.7.7; Req 15.1,
// 15.2, 15.5, 15.10). No database: the budget is the in-memory CountingBudget. Never live
// Gemini.
import { AutopsyReport } from '@sanitarium/contracts';

import { SeedRegistry } from '../../src/demo-lab/seed-registry';
import {
  type AutopsyGenerationInput,
  AutopsyGenerator,
} from '../../src/findings/autopsy-generator';
import { CountingBudget } from '../../src/generation/test-generator.fixture';
import { REDACTED } from '../../src/redaction/redactor';
import {
  FakeGeminiGateway,
  validAutopsyOutput,
  type FakeGeminiStep,
} from '../helpers/fake-gemini-gateway';

const seed = new SeedRegistry().get('LEDGER_TRANSFER');
const CONFIG = { GEMINI_TIMEOUT_MS: 12_000, AUTOPSY_MAX_MS: 15_000 };
const silent = { info: () => undefined };

const input: AutopsyGenerationInput = {
  finding: {
    failureClass: 'UNEXPECTED_CRASH',
    ruleId: 'C1',
    severity: 'HIGH',
    confidence: 'HIGH',
    justification: 'Rule C1: simulated fault (flatline) with status 500.',
    expected: { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 },
    actualStatus: 500,
    deterministicObservation: 'The NEGATIVE_VALUE test received status 500.',
    isPrimary: true,
  },
  category: 'NEGATIVE_VALUE',
  flatline: true,
  stackTrace: 'RangeError: Ledger invariant violated\n    at LedgerService.postDebit',
  seed,
  sourceContext: seed.sourceContext,
  patientLabel: seed.label,
  method: seed.method,
  testName: 'Negative amount',
  payload: { amount: -5, memo: 'contact ward.clerk@example.test', apiKey: 'synthetic-key' },
  actual: { status: 500, bodyExcerpt: '{"error":"Internal Server Error"}' },
};

async function run(step: FakeGeminiStep, remaining = 15_000, budget = new CountingBudget()) {
  const gateway = new FakeGeminiGateway([step]);
  const generator = new AutopsyGenerator(gateway, budget, CONFIG, silent);
  const report = await generator.generate(input, {
    signal: new AbortController().signal,
    remainingMs: () => remaining,
  });
  return { report, gateway, budget };
}

describe('AutopsyGenerator.generate', () => {
  it('stores the AI prose over the rule-based facts as AI_GENERATED', async () => {
    const { report, gateway, budget } = await run({ kind: 'valid' });
    expect(AutopsyReport.safeParse(report).success).toBe(true);
    const ai = validAutopsyOutput();
    expect(report).toMatchObject({
      source: 'AI_GENERATED',
      fallbackReason: null,
      probableRootCause: ai['probableRootCause'],
      interpretation: ai['interpretation'],
      remediation: ai['remediation'],
      forensicCommentary: ai['forensicCommentary'],
      // Classifier facts and the stored source patch are never taken from the model.
      severity: 'HIGH',
      confidence: 'HIGH',
      codeExample: {
        before: seed.sourceContext.before,
        after: seed.sourceContext.after,
        isExactPatch: true,
      },
    });
    expect(report.evidence).toContain(input.finding.deterministicObservation);
    expect(budget.consumed).toBe(1);
    expect(gateway.calls).toEqual([
      expect.objectContaining({ method: 'generateAutopsy', hadSignal: true }),
    ]);
  });

  it('sends only the Sanitized_Copy of the evidence inside the AUTOPSY prompt', async () => {
    const { gateway } = await run({ kind: 'valid' });
    const prompt = gateway.calls[0]!.input;
    expect(prompt.kind).toBe('AUTOPSY');
    const data = JSON.stringify(prompt.data);
    expect(data).toContain(REDACTED);
    expect(data).not.toContain('ward.clerk@example.test');
    expect(data).not.toContain('synthetic-key');
    expect(data).toContain('RangeError: Ledger invariant violated');
    expect(data).toContain('NEGATIVE_VALUE');
  });

  it('cannot let the model mark its own code as an exact patch', async () => {
    const value = {
      ...validAutopsyOutput(),
      severity: 'INFO',
      codeExample: { before: 'x', after: 'rm -rf /', isExactPatch: true },
    };
    const { report } = await run({ kind: 'valid', value });
    expect(report.source).toBe('AI_GENERATED');
    expect(report.severity).toBe('HIGH');
    expect(report.codeExample?.after).toBe(seed.sourceContext.after);
  });

  it.each([
    [{ kind: 'timeout' }, 'TIMEOUT'],
    [{ kind: 'rate_limit' }, 'RATE_LIMIT'],
    [{ kind: 'provider_error' }, 'PROVIDER_ERROR'],
    [{ kind: 'malformed_json' }, 'INVALID_OUTPUT'],
    [{ kind: 'extra_keys' }, 'INVALID_OUTPUT'],
    [{ kind: 'valid', value: { probableRootCause: 'only one field' } }, 'INVALID_OUTPUT'],
  ] as const)('falls back to the rule-based report on %o with reason %s', async (step, reason) => {
    const { report, budget } = await run(step);
    expect(report).toMatchObject({ source: 'DETERMINISTIC_FALLBACK', fallbackReason: reason });
    expect(report.probableRootCause).toBe(seed.autopsyTemplate.rootCause);
    expect(budget.consumed).toBe(1); // consumed before the call, never refunded
  });

  it('makes no call and consumes no budget without a key', async () => {
    const gateway = new FakeGeminiGateway([], { kind: 'valid' }, false);
    const budget = new CountingBudget();
    const report = await new AutopsyGenerator(gateway, budget, CONFIG, silent).generate(input);
    expect(report.fallbackReason).toBe('NOT_CONFIGURED');
    expect([gateway.calls.length, budget.consumed]).toEqual([0, 0]);
  });

  it('makes no provider call with RATE_LIMIT when the budget is exhausted', async () => {
    const { report, gateway } = await run({ kind: 'valid' }, 15_000, new CountingBudget(0));
    expect(report.fallbackReason).toBe('RATE_LIMIT');
    expect(gateway.calls).toHaveLength(0);
  });

  it('skips Gemini with TIME_BUDGET below GEMINI_TIMEOUT_MS, and calls it at the threshold', async () => {
    const short = await run({ kind: 'valid' }, CONFIG.GEMINI_TIMEOUT_MS - 1);
    expect(short.report).toMatchObject({
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'TIME_BUDGET',
    });
    expect([short.gateway.calls.length, short.budget.consumed]).toEqual([0, 0]);
    const atThreshold = await run({ kind: 'valid' }, CONFIG.GEMINI_TIMEOUT_MS);
    expect(atThreshold.report.source).toBe('AI_GENERATED');
  });

  it('turns a budget database error into the fallback instead of throwing', async () => {
    const gateway = new FakeGeminiGateway();
    const failing = { tryConsume: () => Promise.reject(new Error('db down')) };
    const report = await new AutopsyGenerator(gateway, failing, CONFIG, silent).generate(input);
    expect(report).toMatchObject({
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'PROVIDER_ERROR',
    });
    expect(gateway.calls).toHaveLength(0);
  });
});
