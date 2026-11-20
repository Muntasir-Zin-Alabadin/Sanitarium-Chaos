// Test support: synthetic generation seeds for Properties 2 and 28. Excluded from the build.
import { TestCategory, type JsonObject, type JsonValue } from '@sanitarium/contracts';
import fc from 'fast-check';

import { rejectEveryCategory } from '../demo-lab/seeds/common';
import type { GenerationSeed } from './fallback-generator';

const keyArb = fc.constantFrom('name', 'amount', 'note', 'flags', 'nested', 'items');
const valueArb = fc.jsonValue({ maxDepth: 2 }) as fc.Arbitrary<JsonValue>;

/** Mutable baseline objects with at least one nested object or array most of the time. */
export const baselineArb: fc.Arbitrary<JsonObject> = fc.dictionary(
  keyArb,
  fc.oneof(
    valueArb,
    fc.dictionary(keyArb, valueArb, { maxKeys: 2 }),
    fc.array(valueArb, { maxLength: 3 }),
  ),
  { minKeys: 1, maxKeys: 4 },
) as fc.Arbitrary<JsonObject>;

/**
 * A synthetic, unfrozen seed whose fallback payloads are built from the baseline and share
 * its nested objects by reference (the way the real seeds spread their baseline).
 */
export function syntheticSeedArb(
  baseline: fc.Arbitrary<JsonObject> = baselineArb,
): fc.Arbitrary<GenerationSeed> {
  return fc
    .tuple(
      baseline,
      fc.tuple(...TestCategory.options.map(() => fc.tuple(keyArb, valueArb, fc.boolean()))),
    )
    .map(([baselinePayload, changes]) => {
      const fallbackPayloads = Object.fromEntries(
        TestCategory.options.map((category, i) => {
          const [key, value, drop] = changes[i]!;
          const entries = Object.entries(baselinePayload).filter(([k]) => !(drop && k === key));
          if (!drop) entries.push([key, value]);
          return [category, Object.fromEntries(entries) as JsonObject];
        }),
      ) as Record<TestCategory, JsonObject>;
      return { baselinePayload, fallbackPayloads, contract: rejectEveryCategory() };
    });
}

/** Every object and array reachable from a value. */
export function objectRefs(value: unknown, into = new Set<object>()): Set<object> {
  if (value !== null && typeof value === 'object') {
    into.add(value);
    for (const child of Object.values(value)) objectRefs(child, into);
  }
  return into;
}
