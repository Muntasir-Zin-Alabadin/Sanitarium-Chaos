// Test support: the Property 1 validity check of a final TestCase set, shared by the
// Property 1 and Property 28 tests. Excluded from the build. The limit checks are written
// here independently of accept-ai-tests.ts.
import {
  GenSource,
  TestCase,
  TestCategory,
  labelForGenSource,
  type TestCase as TestCaseType,
} from '@sanitarium/contracts';

const LIMITS = { bytes: 4096, depth: 5, stringLength: 2048, arrayLength: 20 };

/** Nesting depth: a scalar is 0, an object or array is 1 plus its deepest child. */
function depthOf(value: unknown): number {
  if (Array.isArray(value)) return 1 + Math.max(0, ...value.map(depthOf));
  if (value !== null && typeof value === 'object') {
    return 1 + Math.max(0, ...Object.values(value).map(depthOf));
  }
  return 0;
}

function withinLimits(value: unknown): boolean {
  if (typeof value === 'string') return value.length <= LIMITS.stringLength;
  if (Array.isArray(value)) return value.length <= LIMITS.arrayLength && value.every(withinLimits);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).every(
      ([key, child]) => key.length <= LIMITS.stringLength && withinLimits(child),
    );
  }
  return true;
}

/** Asserts every clause of Property 1 for a final TestCase set. */
export function expectValidTestSet(cases: readonly TestCaseType[]): void {
  expect(cases.length).toBeGreaterThanOrEqual(8);
  expect(cases.length).toBeLessThanOrEqual(10);
  expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  expect(cases.map((c) => c.ordinal)).toEqual(cases.map((_, i) => i + 1));
  for (const c of cases) {
    const parsed = TestCase.safeParse(c);
    expect(parsed.success ? 'valid' : parsed.error.message).toBe('valid');
    expect(Buffer.byteLength(JSON.stringify(c.payload), 'utf8')).toBeLessThanOrEqual(LIMITS.bytes);
    expect(depthOf(c.payload)).toBeLessThanOrEqual(LIMITS.depth);
    expect(withinLimits(c.payload)).toBe(true);
    expect(GenSource.options).toContain(c.source);
    expect(labelForGenSource(c.source)).toBe(
      c.source === 'AI_GENERATED' ? 'AI GENERATED' : 'DETERMINISTIC FALLBACK',
    );
  }
  if (cases.some((c) => c.source === 'DETERMINISTIC_FALLBACK')) {
    expect(new Set(cases.map((c) => c.category))).toEqual(new Set(TestCategory.options));
  }
}
