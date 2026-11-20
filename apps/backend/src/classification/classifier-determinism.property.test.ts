import { ClassifierRuleId, Confidence, FailureClass, Severity } from '@sanitarium/contracts';
import fc from 'fast-check';

import { SeedRegistry } from '../demo-lab/seed-registry';
import { classify } from './classifier';
import { RULE_TABLE, classifierCaseArb, oracleRule } from './classifier.fixture';

const seedKeys = new SeedRegistry().all().map((seed) => seed.privilegedKeys);

describe('Property 4', () => {
  // Feature: sanitarium-chaos, Property 4: Classifier returns exactly one deterministic class with a justification
  // **Validates: Requirements 14.1, 14.2, 14.3, 14.5, 14.6**
  it('returns one known class, rule, severity, confidence and justification, deterministically', () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(classifierCaseArb(seedKeys), (c) => {
        const seed = { privilegedKeys: c.privilegedKeys };
        const first = classify(c.testCase, c.result, seed);
        const second = classify(structuredClone(c.testCase), { ...c.result }, seed);

        expect(FailureClass.options).toContain(first.failureClass);
        expect(ClassifierRuleId.options).toContain(first.ruleId);
        expect(Severity.options).toContain(first.severity);
        expect(Confidence.options).toContain(first.confidence);
        expect(first.justification.length).toBeGreaterThan(0);
        expect(first.justification.length).toBeLessThanOrEqual(300);
        expect(first.justification).toContain(first.ruleId);

        const rule = oracleRule(c);
        expect(first.ruleId).toBe(rule);
        expect(first).toMatchObject({
          failureClass: RULE_TABLE[rule].cls,
          severity: RULE_TABLE[rule].severity,
          confidence: RULE_TABLE[rule].confidence,
        });

        expect(second).toEqual(first);
        seen.add(first.ruleId);
      }),
    );
    // Guard against a vacuous pass: the generator reaches most rows of the table.
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });
});
