// TestGenerator with the scriptable fake gateway (task 4.7; design 3.7.3, 3.7.4, 3.7.5).
// No database: the budget is the in-memory CountingBudget. Never live Gemini.
import { SeedRegistry } from '../../src/demo-lab/seed-registry';
import { REDACTED } from '../../src/redaction/redactor';
import {
  CountingBudget,
  GENERATION_TEST_CONFIG,
  testGenerator,
} from '../../src/generation/test-generator.fixture';
import { expectValidTestSet } from '../../src/generation/test-set.fixture';
import { FakeGeminiGateway, type FakeGeminiStep } from '../helpers/fake-gemini-gateway';

const seed = new SeedRegistry().get('AUTH_LOGIN');
const EXAM = '0b8f6a52-3c1d-4e7f-8a9b-1c2d3e4f5a6b';
const THRESHOLD = GENERATION_TEST_CONFIG.GEMINI_TIMEOUT_MS + GENERATION_TEST_CONFIG.EXEC_RESERVE_MS;

async function run(step: FakeGeminiStep, remaining = 60_000) {
  const gateway = new FakeGeminiGateway([step]);
  const budget = new CountingBudget();
  const result = await testGenerator(gateway, budget).generate({
    seed,
    examinationId: EXAM,
    signal: new AbortController().signal,
    remainingMs: () => remaining,
  });
  return { result, gateway, budget };
}

describe('TestGenerator.generate with Gemini', () => {
  it('accepts valid model output as AI_GENERATED after consuming one budget count', async () => {
    const { result, gateway, budget } = await run({ kind: 'valid' });
    expect(result).toMatchObject({ source: 'AI_GENERATED', fallbackReason: null, discards: [] });
    expectValidTestSet(result.testCases);
    expect(budget.consumed).toBe(1);
    expect(gateway.calls).toHaveLength(1);
    expect(gateway.calls[0]).toMatchObject({ method: 'generateTests', hadSignal: true });
  });

  it('sends only the Sanitized_Copy: the synthetic password is redacted in the prompt input', async () => {
    const { gateway } = await run({ kind: 'valid' });
    const data = JSON.stringify(gateway.calls[0]!.input.data);
    expect(data).toContain(REDACTED);
    expect(data).not.toContain(JSON.stringify(seed.baselinePayload));
  });

  it.each([
    ['timeout', 'TIMEOUT'],
    ['rate_limit', 'RATE_LIMIT'],
    ['provider_error', 'PROVIDER_ERROR'],
    ['malformed_json', 'INVALID_OUTPUT'],
  ] as const)('falls back on %s with reason %s', async (kind, reason) => {
    const { result, budget } = await run({ kind });
    expect(result).toMatchObject({ source: 'DETERMINISTIC_FALLBACK', fallbackReason: reason });
    expectValidTestSet(result.testCases);
    expect(budget.consumed).toBe(1); // consumed before the call, never refunded
  });

  it('discards extra-key items and falls back with INVALID_OUTPUT when none remain', async () => {
    const { result } = await run({ kind: 'extra_keys' });
    expect(result.fallbackReason).toBe('INVALID_OUTPUT');
    expect(result.discards.every((d) => d.reason === 'unknown_property')).toBe(true);
    expect(result.discards).toHaveLength(9);
  });

  it('skips Gemini with TIME_BUDGET below GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS', async () => {
    const { result, gateway, budget } = await run({ kind: 'valid' }, THRESHOLD - 1);
    expect(result).toMatchObject({
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'TIME_BUDGET',
    });
    expect(gateway.calls).toHaveLength(0);
    expect(budget.consumed).toBe(0);
    const atThreshold = await run({ kind: 'valid' }, THRESHOLD);
    expect(atThreshold.result.source).toBe('AI_GENERATED');
  });

  it('makes no provider call with RATE_LIMIT when the budget is exhausted', async () => {
    const gateway = new FakeGeminiGateway();
    const result = await testGenerator(gateway, new CountingBudget(0)).generate({
      seed,
      examinationId: EXAM,
    });
    expect(result.fallbackReason).toBe('RATE_LIMIT');
    expect(gateway.calls).toHaveLength(0);
  });

  it('turns a budget database error into the fallback instead of throwing', async () => {
    const gateway = new FakeGeminiGateway();
    const failing = { tryConsume: () => Promise.reject(new Error('db down')) };
    const result = await testGenerator(gateway, failing).generate({ seed, examinationId: EXAM });
    expect(result).toMatchObject({
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'PROVIDER_ERROR',
    });
    expect(gateway.calls).toHaveLength(0);
  });
});
