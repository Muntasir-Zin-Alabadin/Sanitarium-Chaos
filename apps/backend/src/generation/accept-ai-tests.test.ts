import { TestCategory, type TestCategory as Category } from '@sanitarium/contracts';

import { SeedRegistry } from '../demo-lab/seed-registry';
import { acceptAiTests } from './accept-ai-tests';
import { CountingBudget, testGenerator } from './test-generator.fixture';
import { expectValidTestSet } from './test-set.fixture';

const seed = new SeedRegistry().get('AUTH_LOGIN');
const EXAM = '0b8f6a52-3c1d-4e7f-8a9b-1c2d3e4f5a6b';

function item(category: Category, payload: unknown, extra: Record<string, unknown> = {}) {
  return {
    category,
    name: `AI ${category}`,
    purpose: 'probe',
    securityConcern: 'validation',
    payloadJson: JSON.stringify(payload),
    ...extra,
  };
}

/** Nine valid items, one per category, each with a distinct payload. */
const nine = () =>
  TestCategory.options.map((c, i) => item(c, { username: `u${i}`, password: 'p' }));

describe('acceptAiTests', () => {
  it('accepts nine valid items as AI_GENERATED with Outcome_Rules expectations', () => {
    const result = acceptAiTests({ testCases: nine() }, seed, EXAM);
    expect(result.source).toBe('AI_GENERATED');
    expect(result.fallbackReason).toBeNull();
    expect(result.discards).toEqual([]);
    expectValidTestSet(result.testCases);
    for (const t of result.testCases) {
      expect(t.source).toBe('AI_GENERATED');
      expect(t.expectedOutcome).toEqual(seed.contract[t.category]);
    }
  });

  it('uses the full fallback with INVALID_OUTPUT for an invalid envelope', () => {
    for (const raw of [null, 'text', [], { testCases: nine(), extra: 1 }, { testCases: 'x' }]) {
      const result = acceptAiTests(raw, seed, EXAM);
      expect(result).toMatchObject({
        source: 'DETERMINISTIC_FALLBACK',
        fallbackReason: 'INVALID_OUTPUT',
      });
      expect(result.testCases).toHaveLength(9);
    }
  });

  it('uses the full fallback with INVALID_OUTPUT when every item is discarded', () => {
    const result = acceptAiTests({ testCases: [item('NULL_VALUE', [1])] }, seed, EXAM);
    expect(result.fallbackReason).toBe('INVALID_OUTPUT');
    expect(result.discards).toEqual([{ ordinal: 0, reason: 'payload_not_object' }]);
  });

  it('discards only the bad items, each with its reason, and keeps the others', () => {
    const items = [
      ...nine(),
      item('NULL_VALUE', { a: 1 }, { expectedOutcome: { kind: 'NO_SERVER_ERROR' } }),
      { ...item('NULL_VALUE', { b: 1 }), payloadJson: '{not json' },
      item('NULL_VALUE', { c: 'x'.repeat(2049) }),
      item('NULL_VALUE', { d: { e: { f: { g: { h: { i: 1 } } } } } }), // depth 6
      item('NULL_VALUE', { i: Array.from({ length: 21 }, () => 0) }),
      { ...item('NULL_VALUE', {}), payloadJson: '{"n":1e999}' },
      item('NULL_VALUE', { username: 'u0', password: 'p' }), // duplicate of item 0
      { ...item('NULL_VALUE', {}), category: 'NOT_A_CATEGORY' },
    ];
    const result = acceptAiTests({ testCases: items }, seed, EXAM);
    expect(result.discards).toEqual([
      { ordinal: 9, reason: 'unknown_property' },
      { ordinal: 10, reason: 'payload_not_json' },
      { ordinal: 11, reason: 'payload_string_too_long' },
      { ordinal: 12, reason: 'payload_too_deep' },
      { ordinal: 13, reason: 'payload_array_too_long' },
      { ordinal: 14, reason: 'payload_invalid_number' },
      { ordinal: 15, reason: 'duplicate' },
      { ordinal: 16, reason: 'invalid_item' },
    ]);
    expect(result.testCases).toHaveLength(9);
    expect(result.source).toBe('AI_GENERATED');
  });

  it('accepts a payload at the depth limit and rejects one over 4096 bytes', () => {
    const atLimit = acceptAiTests(
      { testCases: [item('NESTED_OBJECT', { a: { b: { c: { d: { e: 1 } } } } })] },
      seed,
      EXAM,
    );
    expect(atLimit.discards).toEqual([]);
    const big = { a: 'x'.repeat(2000), b: 'y'.repeat(2000), c: 'z'.repeat(200) };
    const over = acceptAiTests({ testCases: [item('OVERSIZED_INPUT', big)] }, seed, EXAM);
    expect(over.discards).toEqual([{ ordinal: 0, reason: 'payload_too_large' }]);
  });

  it('caps the set at 10 items', () => {
    const items = Array.from({ length: 12 }, (_, i) =>
      item(TestCategory.options[i % 9]!, { username: `cap${i}` }),
    );
    const result = acceptAiTests({ testCases: items }, seed, EXAM);
    expect(result.testCases).toHaveLength(10);
    expect(result.discards).toEqual([
      { ordinal: 10, reason: 'over_cap' },
      { ordinal: 11, reason: 'over_cap' },
    ]);
  });

  it('tops up missing categories from the fallback and labels each case by its source', () => {
    const items = nine().slice(0, 5);
    const result = acceptAiTests({ testCases: items }, seed, EXAM);
    expect(result.source).toBe('MIXED');
    expectValidTestSet(result.testCases);
    expect(result.testCases.map((t) => t.source)).toEqual([
      ...Array<string>(5).fill('AI_GENERATED'),
      ...Array<string>(4).fill('DETERMINISTIC_FALLBACK'),
    ]);
  });

  it('drops later AI duplicates of a category to fit every missing category under 10', () => {
    // Nine items over six categories: three categories are missing and only one slot is free.
    const cats: Category[] = [
      'NULL_VALUE',
      'NULL_VALUE',
      'NULL_VALUE',
      'TYPE_MISMATCH',
      'TYPE_MISMATCH',
      'NEGATIVE_VALUE',
      'BOUNDARY_VALUE',
      'NESTED_OBJECT',
      'MISSING_REQUIRED',
    ];
    const items = cats.map((c, i) => item(c, { username: `dup${i}` }));
    const result = acceptAiTests({ testCases: items }, seed, EXAM);
    expectValidTestSet(result.testCases);
    expect(result.testCases).toHaveLength(10);
    expect(result.discards).toEqual([
      { ordinal: 4, reason: 'dropped_for_coverage' },
      { ordinal: 2, reason: 'dropped_for_coverage' },
    ]);
  });

  it('keeps the AI note for display and never takes an expectation from the model', () => {
    const items = nine();
    items[0] = item('MISSING_REQUIRED', { only: 1 }, { aiNote: 'expected: 200 OK' });
    const result = acceptAiTests({ testCases: items }, seed, EXAM);
    expect(result.testCases[0]).toMatchObject({
      aiNote: 'expected: 200 OK',
      expectedOutcome: { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 },
    });
  });
});

describe('TestGenerator.generate (no key)', () => {
  it('returns the fallback set with NOT_CONFIGURED and consumes no budget', async () => {
    const budget = new CountingBudget();
    const result = await testGenerator(undefined, budget).generate({ seed, examinationId: EXAM });
    expect(result).toMatchObject({
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'NOT_CONFIGURED',
      discards: [],
    });
    expectValidTestSet(result.testCases);
    expect(budget.consumed).toBe(0);
  });
});
