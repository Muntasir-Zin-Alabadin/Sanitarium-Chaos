import { TestCategory } from '@sanitarium/contracts';
import fc from 'fast-check';

import { SeedRegistry } from '../demo-lab/seed-registry';
import { fallbackTests, type GenerationSeed } from './fallback-generator';
import { objectRefs, syntheticSeedArb } from './generation-seed.fixture';
import { expectValidTestSet } from './test-set.fixture';

const registry = new SeedRegistry();

const seedArb = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom<GenerationSeed>(...registry.all()) },
  { weight: 1, arbitrary: syntheticSeedArb() },
);

describe('Property 28', () => {
  // Feature: sanitarium-chaos, Property 28: The Fallback_Generator is deterministic and complete
  // **Validates: Requirements 8.3, 9.4, 9.7**
  it('returns equal sets for equal input, one per category, copied from the seed payloads', () => {
    fc.assert(
      fc.property(seedArb, fc.uuid(), (seed, examinationId) => {
        const first = fallbackTests(seed, examinationId);
        const second = fallbackTests(seed, examinationId);
        expect(second).toEqual(first);

        expect(first.map((t) => t.category).sort()).toEqual([...TestCategory.options].sort());

        const seedRefs = objectRefs(seed.baselinePayload);
        for (const payload of Object.values(seed.fallbackPayloads)) objectRefs(payload, seedRefs);
        for (const t of first) {
          expect(t.payload).toEqual(seed.fallbackPayloads[t.category]);
          for (const ref of objectRefs(t.payload)) expect(seedRefs.has(ref)).toBe(false);
        }

        expectValidTestSet(first);
      }),
    );
  });
});
