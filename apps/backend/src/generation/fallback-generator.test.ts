import { TestCase, TestCategory } from '@sanitarium/contracts';

import { SeedRegistry } from '../demo-lab/seed-registry';
import { fallbackTests } from './fallback-generator';

const registry = new SeedRegistry();
const EXAM = '0b8f6a52-3c1d-4e7f-8a9b-1c2d3e4f5a6b';

describe('fallbackTests (Fallback_Generator)', () => {
  it('emits the nine seed fallback payloads in category order as valid TestCases', () => {
    for (const seed of registry.all()) {
      const tests = fallbackTests(seed, EXAM);
      expect(tests.map((t) => t.category)).toEqual(TestCategory.options);
      expect(tests.map((t) => t.ordinal)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      for (const t of tests) {
        expect(TestCase.safeParse(t).success).toBe(true);
        expect(t.payload).toEqual(seed.fallbackPayloads[t.category]);
        expect(t.payload).not.toBe(seed.fallbackPayloads[t.category]);
        expect(t.source).toBe('DETERMINISTIC_FALLBACK');
        expect(t).not.toHaveProperty('aiNote');
        expect(t.expectedOutcome).toEqual({
          kind: 'REJECT_CLIENT_ERROR',
          statusMin: 400,
          statusMax: 499,
        });
      }
      expect(new Set(tests.map((t) => t.id)).size).toBe(9);
    }
  });

  it('names each test after the field its payload exercises', () => {
    expect(fallbackTests(registry.get('AUTH_LOGIN'), EXAM).map((t) => t.name)).toEqual([
      'Missing password',
      'Null password',
      'Wrong type for username',
      'Negative rememberDays',
      'Boundary rememberDays',
      'Nested object in username',
      'Oversized username',
      'Privileged property',
      'SQL canary in username',
    ]);
    expect(fallbackTests(registry.get('LEDGER_TRANSFER'), EXAM).map((t) => t.name)).toEqual([
      'Missing toAccount',
      'Null toAccount',
      'Wrong type for amount',
      'Negative amount',
      'Boundary amount',
      'Nested object in amount',
      'Oversized memo',
      'Privileged property',
      'SQL canary in memo',
    ]);
    expect(fallbackTests(registry.get('PROFILE_UPDATE'), EXAM).map((t) => t.name)).toEqual([
      'Missing displayName',
      'Null displayName',
      'Wrong type for notifications',
      'Negative itemsPerPage',
      'Boundary displayName',
      'Nested object in preferences',
      'Oversized bio',
      'Privileged property',
      'SQL canary in bio',
    ]);
  });

  it('is deterministic per Examination and gives other ids to another Examination', () => {
    const seed = registry.get('LEDGER_TRANSFER');
    expect(fallbackTests(seed, EXAM)).toEqual(fallbackTests(seed, EXAM));
    const other = fallbackTests(seed, '7d9e2f40-1a2b-4c3d-9e8f-0a1b2c3d4e5f').map((t) => t.id);
    expect(other.some((id) => fallbackTests(seed, EXAM).some((t) => t.id === id))).toBe(false);
  });

  it('returns payloads that can be changed without touching the seed', () => {
    const seed = registry.get('PROFILE_UPDATE');
    const [first] = fallbackTests(seed, EXAM);
    first!.payload.bio = 'changed';
    expect(seed.fallbackPayloads.MISSING_REQUIRED).toEqual({ bio: 'x' });
  });
});
