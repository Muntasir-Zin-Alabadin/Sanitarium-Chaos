import type { JsonObject } from '@sanitarium/contracts';
import fc from 'fast-check';

import { acceptAiTests } from './accept-ai-tests';
import { rawOutputArb, validItemArb } from './ai-test-acceptance.fixture';
import { baselineArb, objectRefs, syntheticSeedArb } from './generation-seed.fixture';
import { SYNTHETIC_PROMPT_FACTS, testGenerator } from './test-generator.fixture';

/** Raw output that may also carry the baseline itself as an AI payload. */
function rawWithBaselineArb(baseline: JsonObject): fc.Arbitrary<unknown> {
  return fc.oneof(
    rawOutputArb,
    fc.array(validItemArb, { minLength: 1, maxLength: 9 }).map((items) => ({
      testCases: items.map((item, i) =>
        i === 0 ? { ...item, payloadJson: JSON.stringify(baseline) } : item,
      ),
    })),
  );
}

const caseArb = baselineArb.chain((baseline) =>
  fc.tuple(
    syntheticSeedArb(fc.constant(baseline)),
    rawWithBaselineArb(baseline),
    fc.constantFrom('fallback', 'ai'),
    fc.uuid(),
  ),
);

/** Writes into every object and array of a value, to expose any shared reference. */
function scribble(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(scribble);
    value.push('scribbled');
  } else if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) scribble(child);
    (value as Record<string, unknown>).scribbled = true;
  }
}

describe('Property 2', () => {
  // Feature: sanitarium-chaos, Property 2: Baseline payload is never mutated
  // **Validates: Requirements 8.6**
  it('leaves the baseline deep-equal to its copy and shares no reference with any payload', async () => {
    const generator = testGenerator();
    await fc.assert(
      fc.asyncProperty(caseArb, async ([seed, raw, path, examinationId]) => {
        const before = structuredClone(seed.baselinePayload);
        const result =
          path === 'fallback'
            ? await generator.generate({
                seed: { ...seed, ...SYNTHETIC_PROMPT_FACTS },
                examinationId,
              })
            : acceptAiTests(raw, seed, examinationId);
        expect(seed.baselinePayload).toEqual(before);

        const baselineRefs = objectRefs(seed.baselinePayload);
        for (const t of result.testCases) {
          for (const ref of objectRefs(t.payload)) expect(baselineRefs.has(ref)).toBe(false);
        }

        // Changing every generated payload leaves the baseline untouched.
        for (const t of result.testCases) scribble(t.payload);
        expect(seed.baselinePayload).toEqual(before);
      }),
    );
  });
});
