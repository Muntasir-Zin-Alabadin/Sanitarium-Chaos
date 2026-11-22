import { PRIMARY_UNTREATED_IS_CRASH, TestCasePayload, TestCategory } from '@sanitarium/contracts';

import { SeedDefinition } from './seed-definition.schema';
import { SEEDS, SeedRegistry, loadSeed } from './seed-registry';
import { AUTH_LOGIN_SEED } from './seeds/auth-login.seed';
import { LEDGER_TRANSFER_SEED } from './seeds/ledger-transfer.seed';
import { PROFILE_UPDATE_SEED } from './seeds/profile-update.seed';

const INPUTS = [AUTH_LOGIN_SEED, LEDGER_TRANSFER_SEED, PROFILE_UPDATE_SEED];
const CATEGORIES = [...TestCategory.options].sort();

/** Baseline string fields that are neither credentials nor personal data. */
const NON_PERSONAL_FIELDS = new Set(['currency']);
/** Marker every synthetic value carries (design 3.5.6: `Syn-`, `SYN-ACC-`, `demo_`, ...). */
const SYNTHETIC_MARKER = /syn|demo/i;

describe('Demo_Lab seed definitions', () => {
  it.each(INPUTS.map((input) => [input.seedKey, input] as const))('%s parses', (_key, input) => {
    const result = SeedDefinition.safeParse(input);
    expect(result.error?.issues).toBeUndefined();
  });

  it('holds the three seeds in the fixed order', () => {
    expect(SEEDS.map((seed) => seed.seedKey)).toEqual([
      'AUTH_LOGIN',
      'LEDGER_TRANSFER',
      'PROFILE_UPDATE',
    ]);
  });

  describe.each(SEEDS.map((seed) => [seed.seedKey, seed] as const))('%s', (_key, seed) => {
    it('has all nine contract and fallbackPayloads keys', () => {
      expect(Object.keys(seed.contract).sort()).toEqual(CATEGORIES);
      expect(Object.keys(seed.fallbackPayloads).sort()).toEqual(CATEGORIES);
    });

    it('expects a client error for every category (P0 contract)', () => {
      for (const outcome of Object.values(seed.contract)) {
        expect(outcome).toEqual({ kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 });
      }
    });

    it('has exactly one primaryVulnerability rule and ends with success', () => {
      expect(seed.rules.filter((rule) => rule.kind === 'primaryVulnerability')).toHaveLength(1);
      expect(seed.rules[seed.rules.length - 1]?.kind).toBe('success');
    });

    it('uses the triggering payload as the fallback test of the primary category', () => {
      const primary = seed.primaryVulnerability;
      expect(seed.fallbackPayloads[primary.category]).toEqual(primary.triggerPayload);
    });

    it('matches PRIMARY_UNTREATED_IS_CRASH (design 4.3.4.2)', () => {
      const primary = seed.primaryVulnerability;
      expect(PRIMARY_UNTREATED_IS_CRASH[seed.seedKey]).toBe(
        primary.untreated.status >= 500 && primary.untreatedPassThrough === undefined,
      );
    });

    it('has fallback payloads that fit a stored TestCase payload', () => {
      for (const payload of Object.values(seed.fallbackPayloads)) {
        expect(TestCasePayload.safeParse(payload).success).toBe(true);
      }
    });

    it('flags every credential and personal value as synthetic', () => {
      for (const [field, value] of Object.entries(seed.baselinePayload)) {
        if (typeof value !== 'string' || NON_PERSONAL_FIELDS.has(field)) continue;
        expect(seed.syntheticFields).toContain(field);
        expect(value).toMatch(SYNTHETIC_MARKER);
      }
      for (const field of seed.syntheticFields) {
        expect(Object.hasOwn(seed.baselinePayload, field)).toBe(true);
      }
    });

    it('never uses the word "real" (seed text may reach the Frontend)', () => {
      expect(JSON.stringify(seed)).not.toMatch(/\breal/i);
    });

    it('is deeply frozen', () => {
      expect(Object.isFrozen(seed)).toBe(true);
      expect(Object.isFrozen(seed.baselinePayload)).toBe(true);
      expect(Object.isFrozen(seed.rules[0])).toBe(true);
      expect(Object.isFrozen(seed.fallbackPayloads.NESTED_OBJECT)).toBe(true);
    });
  });

  it('rejects a seed with a second primaryVulnerability rule', () => {
    const input = {
      ...AUTH_LOGIN_SEED,
      rules: [{ kind: 'primaryVulnerability' }, ...AUTH_LOGIN_SEED.rules],
    };
    expect(SeedDefinition.safeParse(input).success).toBe(false);
  });

  it('rejects a seed with a missing contract or fallback category', () => {
    const withoutSqlCanary = (record: object) =>
      Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'SQL_CANARY'));
    const contract = withoutSqlCanary(LEDGER_TRANSFER_SEED.contract);
    const fallbackPayloads = withoutSqlCanary(LEDGER_TRANSFER_SEED.fallbackPayloads);
    expect(Object.keys(contract)).toHaveLength(8);
    expect(SeedDefinition.safeParse({ ...LEDGER_TRANSFER_SEED, contract }).success).toBe(false);
    expect(SeedDefinition.safeParse({ ...LEDGER_TRANSFER_SEED, fallbackPayloads }).success).toBe(
      false,
    );
  });

  it('rejects unknown properties and an invalid regular expression', () => {
    expect(SeedDefinition.safeParse({ ...PROFILE_UPDATE_SEED, extra: true }).success).toBe(false);
    const badPattern = {
      ...LEDGER_TRANSFER_SEED,
      rules: LEDGER_TRANSFER_SEED.rules.map((rule) =>
        rule.kind === 'pattern' ? { ...rule, pattern: '([' } : rule,
      ),
    };
    expect(() => loadSeed(badPattern)).toThrow();
  });
});

describe('SeedRegistry', () => {
  const registry = new SeedRegistry();

  it('returns every seed by key', () => {
    expect(registry.all()).toBe(SEEDS);
    for (const seed of SEEDS) expect(registry.get(seed.seedKey)).toBe(seed);
  });

  it('throws for a key that is not a Demo_Lab seed', () => {
    expect(() => registry.get('UNKNOWN' as never)).toThrow('unknown seed key');
  });
});
