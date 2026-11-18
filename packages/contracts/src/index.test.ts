import { CONTRACTS_VERSION, FACILITY_NAME } from './index';

describe('contracts constants', () => {
  it('exports the facility name', () => {
    expect(FACILITY_NAME).toBe('Sanitarium Chaos');
  });

  it('exports a semver contracts version', () => {
    expect(CONTRACTS_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
