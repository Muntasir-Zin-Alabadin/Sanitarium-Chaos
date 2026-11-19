import fc from 'fast-check';

describe('global fast-check configuration (jest.setup.cjs)', () => {
  it('runs 100 cases per property with verbose failure reports', () => {
    const config = fc.readConfigureGlobal();
    expect(config.numRuns).toBe(100);
    expect(config.verbose).toBe(fc.VerbosityLevel.Verbose);
    expect(typeof config.reporter).toBe('function');
  });

  it('applies to fc.assert without per-test parameters', () => {
    let runs = 0;
    fc.assert(
      fc.property(fc.integer(), () => {
        runs += 1;
      }),
    );
    expect(runs).toBe(100);
  });
});
