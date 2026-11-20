import fc from 'fast-check';

import { SeedRegistry } from '../demo-lab/seed-registry';
import { acceptAiTests } from './accept-ai-tests';
import { rawOutputArb } from './ai-test-acceptance.fixture';
import { expectValidTestSet } from './test-set.fixture';

const seeds = new SeedRegistry().all();

describe('Property 1', () => {
  // Feature: sanitarium-chaos, Property 1: Generated test sets are valid
  // **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.7, 10.5, 10.6**
  it('yields 8 to 10 valid, unique, bounded, labeled TestCases for any model output', () => {
    const sources = new Set<string>();
    fc.assert(
      fc.property(
        fc.constantFrom(...seeds),
        rawOutputArb,
        fc.uuid(),
        (seed, raw, examinationId) => {
          const result = acceptAiTests(raw, seed, examinationId);
          expectValidTestSet(result.testCases);

          // The set source matches the per-case sources.
          const caseSources = new Set(result.testCases.map((t) => t.source));
          const expectedSource =
            caseSources.size === 2
              ? 'MIXED'
              : caseSources.has('AI_GENERATED')
                ? 'AI_GENERATED'
                : 'DETERMINISTIC_FALLBACK';
          expect(result.source).toBe(expectedSource);
          expect(result.fallbackReason).toBe(
            expectedSource === 'DETERMINISTIC_FALLBACK' ? 'INVALID_OUTPUT' : null,
          );
          expect(result.discards.length).toBeLessThanOrEqual(20);
          sources.add(result.source);
        },
      ),
    );
    // Guard against a vacuous pass: all three set sources occur.
    expect([...sources].sort()).toEqual(['AI_GENERATED', 'DETERMINISTIC_FALLBACK', 'MIXED']);
  });
});
