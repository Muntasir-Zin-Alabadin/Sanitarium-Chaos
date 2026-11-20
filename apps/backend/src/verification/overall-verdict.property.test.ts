// Property 6 (design section 6; Req 18.4, 18.5): the Verify Cure verdict is PASS exactly
// when the assertion list is non-empty and every assertion passed; otherwise FAIL with the
// ids of the failed assertions in list order.
//
// Generators: arbitrary lists (empty, any length, repeated ids) and lists biased to all
// passing, so both verdicts are reached often. The oracle walks the list with a plain loop.
import fc from 'fast-check';
import { VerificationAssertionId } from '@sanitarium/contracts';

import { overallVerdict } from './verify-assertions';

const itemArb = (passed: fc.Arbitrary<boolean>) =>
  fc.record({ id: fc.constantFrom(...VerificationAssertionId.options), passed });

const listArb = fc.oneof(
  fc.array(itemArb(fc.boolean()), { maxLength: 12 }),
  // Mostly passing lists, including the full A1 to A6 shape with at most one failure.
  fc.array(itemArb(fc.oneof({ weight: 9, arbitrary: fc.constant(true) }, fc.constant(false))), {
    minLength: 1,
    maxLength: 6,
  }),
  fc
    .tuple(fc.nat({ max: 6 }), fc.boolean())
    .map(([failAt, anyFail]) =>
      VerificationAssertionId.options.map((id, i) => ({ id, passed: !(anyFail && i === failAt) })),
    ),
);

describe('Property 6', () => {
  // Feature: sanitarium-chaos, Property 6: Verify Cure passes if and only if all assertions pass
  // **Validates: Requirements 18.4, 18.5**
  it('is PASS exactly for a non-empty all-passed list, else FAIL with the failed ids', () => {
    let passes = 0;
    let fails = 0;
    fc.assert(
      fc.property(listArb, (list) => {
        const snapshot = JSON.stringify(list);
        const failedIds: string[] = [];
        let allPassed = true;
        for (const item of list) {
          if (item.passed !== true) {
            allPassed = false;
            failedIds.push(item.id);
          }
        }
        const expected = list.length > 0 && allPassed ? 'PASS' : 'FAIL';

        const verdict = overallVerdict(list);
        expect(verdict).toEqual({ result: expected, failed: failedIds });
        expect(JSON.stringify(list)).toBe(snapshot);
        if (expected === 'PASS') passes += 1;
        else fails += 1;
      }),
      { numRuns: 100 },
    );
    // Guard against a vacuous pass: both verdicts are exercised.
    expect(passes).toBeGreaterThanOrEqual(10);
    expect(fails).toBeGreaterThanOrEqual(10);
  });
});
