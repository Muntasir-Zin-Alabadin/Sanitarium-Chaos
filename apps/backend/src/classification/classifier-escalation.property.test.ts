import fc from 'fast-check';

import { SeedRegistry } from '../demo-lab/seed-registry';
import { classify } from './classifier';
import { classifierCaseArb, oracleS1, oracleS2, statusArb } from './classifier.fixture';

const seedKeys = new SeedRegistry().all().map((seed) => seed.privilegedKeys);

// Mostly server errors or flatlines, plus some other results for the "only when" half.
const crashStatus = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 500, max: 599 }) },
  { weight: 2, arbitrary: statusArb },
);

describe('Property 5', () => {
  // Feature: sanitarium-chaos, Property 5: A server error is not escalated without an evidence rule
  // **Validates: Requirements 14.7**
  it('classifies a 5xx or flatline without S1/S2 evidence as UNEXPECTED_CRASH only', () => {
    let crashes = 0;
    let escalated = 0;
    fc.assert(
      fc.property(classifierCaseArb(seedKeys, crashStatus, fc.boolean()), (c) => {
        const out = classify(c.testCase, c.result, { privilegedKeys: c.privilegedKeys });
        const evidence = oracleS1(c) || oracleS2(c);
        const serverError = c.result.status >= 500 || c.result.flatline;

        // POTENTIAL_SECURITY_ISSUE exactly when an evidence rule matched.
        expect(out.failureClass === 'POTENTIAL_SECURITY_ISSUE').toBe(evidence);

        if (serverError && !evidence) {
          crashes += 1;
          expect(out.failureClass).toBe('UNEXPECTED_CRASH');
          expect(out.justification).toContain('unhandled server error observed');
          expect(out.justification).not.toMatch(/vulnerab/i);
        }
        if (serverError && evidence) escalated += 1;
      }),
    );
    expect(crashes).toBeGreaterThanOrEqual(20);
    expect(escalated).toBeGreaterThanOrEqual(1);
  });
});
