import { TestCategory } from '@sanitarium/contracts';

import { SeedRegistry } from '../demo-lab/seed-registry';
import { expectedFor } from './outcome-rules';

const registry = new SeedRegistry();

describe('expectedFor (Outcome_Rules)', () => {
  it('maps every category of every P0 seed to REJECT_CLIENT_ERROR (any 4xx)', () => {
    for (const seed of registry.all()) {
      for (const category of TestCategory.options) {
        expect(expectedFor(category, seed)).toEqual({
          kind: 'REJECT_CLIENT_ERROR',
          statusMin: 400,
          statusMax: 499,
        });
      }
    }
  });

  it('defaults to NO_SERVER_ERROR for a category without a rule (Req 8.12)', () => {
    expect(expectedFor('SQL_CANARY', { contract: {} })).toEqual({ kind: 'NO_SERVER_ERROR' });
    expect(
      expectedFor('NULL_VALUE', { contract: { SQL_CANARY: { kind: 'NO_SERVER_ERROR' } } }),
    ).toEqual({ kind: 'NO_SERVER_ERROR' });
  });

  it('ignores inherited properties of the contract object', () => {
    const contract = Object.create({
      NULL_VALUE: { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 },
    }) as Record<string, never>;
    expect(expectedFor('NULL_VALUE', { contract })).toEqual({ kind: 'NO_SERVER_ERROR' });
  });

  it('returns a fresh object, not a reference into the frozen seed', () => {
    const seed = registry.get('AUTH_LOGIN');
    const outcome = expectedFor('NULL_VALUE', seed);
    expect(outcome).not.toBe(seed.contract.NULL_VALUE);
    expect(Object.isFrozen(outcome)).toBe(false);
  });
});
