// Property 30 (task 4.10; design 3.7.4, 3.7.7, 6). With too little time left, neither the
// TestGenerator (remaining < GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS) nor the AutopsyGenerator
// (remaining < GEMINI_TIMEOUT_MS) calls the provider or consumes budget; the result is the
// deterministic fallback with reason TIME_BUDGET. Fake gateway only, never live Gemini.
import fc from 'fast-check';

import { SEEDS, type Seed } from '../../src/demo-lab/seed-registry';
import {
  type AutopsyGenerationInput,
  AutopsyGenerator,
} from '../../src/findings/autopsy-generator';
import { CountingBudget, testGenerator } from '../../src/generation/test-generator.fixture';
import { expectValidTestSet } from '../../src/generation/test-set.fixture';
import { FakeGeminiGateway } from '../helpers/fake-gemini-gateway';

const silent = { info: () => undefined };

/** Timing settings that satisfy the startup invariants (design 3.9). */
const timingArb = fc
  .record({
    gemini: fc.integer({ min: 1_000, max: 30_000 }),
    reserve: fc.integer({ min: 1_000, max: 30_000 }),
    examSlack: fc.integer({ min: 1, max: 60_000 }),
    autopsySlack: fc.integer({ min: 1, max: 10_000 }),
  })
  .map((t) => ({
    GEMINI_TIMEOUT_MS: t.gemini,
    EXEC_RESERVE_MS: t.reserve,
    EXAM_MAX_MS: t.gemini + t.reserve + t.examSlack,
    AUTOPSY_MAX_MS: t.gemini + t.autopsySlack,
  }));

/** A remaining time strictly below `threshold`, including an already passed deadline. */
const shortOf = (threshold: number): fc.Arbitrary<number> =>
  fc.integer({ min: -5_000, max: threshold - 1 });

const scenarioArb = fc.oneof(
  timingArb.chain((config) =>
    fc.record({
      kind: fc.constant('EXAMINATION' as const),
      config: fc.constant(config),
      remaining: shortOf(config.GEMINI_TIMEOUT_MS + config.EXEC_RESERVE_MS),
    }),
  ),
  timingArb.chain((config) =>
    fc.record({
      kind: fc.constant('AUTOPSY' as const),
      config: fc.constant(config),
      remaining: shortOf(config.GEMINI_TIMEOUT_MS),
    }),
  ),
);

function autopsyInput(seed: Seed): AutopsyGenerationInput {
  return {
    finding: {
      failureClass: 'UNEXPECTED_CRASH',
      ruleId: 'C1',
      severity: 'HIGH',
      confidence: 'HIGH',
      justification: 'Rule C1: simulated fault (flatline) with status 500.',
      expected: { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 },
      actualStatus: 500,
      deterministicObservation: 'The test received status 500.',
      isPrimary: true,
    },
    category: 'NEGATIVE_VALUE',
    flatline: true,
    stackTrace: 'Error: synthetic fault',
    seed,
    sourceContext: seed.sourceContext,
    patientLabel: seed.label,
    method: seed.method,
    testName: 'Synthetic test',
    payload: seed.fallbackPayloads.NEGATIVE_VALUE,
    actual: { status: 500, bodyExcerpt: '{"error":"Internal Server Error"}' },
  };
}

describe('Property 30', () => {
  // Feature: sanitarium-chaos, Property 30: A short remaining budget skips Gemini
  // **Validates: Requirements 9.10, 15.10**
  it('makes no provider call and returns the fallback with TIME_BUDGET when too little time is left', async () => {
    await fc.assert(
      fc.asyncProperty(
        scenarioArb,
        fc.constantFrom<Seed>(...SEEDS),
        fc.uuid(),
        async (scenario, seed, examinationId) => {
          // A configured gateway with valid output: only the time rule can stop the call.
          const gateway = new FakeGeminiGateway([], { kind: 'valid' });
          const budget = new CountingBudget();
          const context = {
            signal: new AbortController().signal,
            remainingMs: () => scenario.remaining,
          };

          if (scenario.kind === 'EXAMINATION') {
            const result = await testGenerator(gateway, budget, scenario.config).generate({
              seed,
              examinationId,
              ...context,
            });
            expect(result).toMatchObject({
              source: 'DETERMINISTIC_FALLBACK',
              fallbackReason: 'TIME_BUDGET',
            });
            expectValidTestSet(result.testCases);
          } else {
            const report = await new AutopsyGenerator(
              gateway,
              budget,
              scenario.config,
              silent,
            ).generate(autopsyInput(seed), context);
            expect(report).toMatchObject({
              source: 'DETERMINISTIC_FALLBACK',
              fallbackReason: 'TIME_BUDGET',
            });
          }
          expect(gateway.calls).toHaveLength(0);
          expect(budget.consumed).toBe(0);
        },
      ),
    );
  });
});
