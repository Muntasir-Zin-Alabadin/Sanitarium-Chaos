// Global fast-check settings shared by every Jest project (Req 32.7, design 8.1,
// testing steering). Each package's jest.setup.cjs passes in its own fast-check
// instance, so the settings apply to the module instance its tests import.
//
// - numRuns 100 for every property (a test may lower it only for database
//   concurrency properties, with a one-line reason).
// - On failure the reporter logs the seed, the shrink path and the counterexample,
//   then throws fast-check's verbose report (which repeats them).
// - Reproduce a failing run with FC_SEED=<seed> (and the logged path, if needed).
'use strict';

const NUM_RUNS = 100;

/** @param {string | undefined} raw */
function parseSeed(raw) {
  if (raw === undefined || raw.trim() === '') return undefined;
  const seed = Number(raw);
  if (!Number.isSafeInteger(seed)) {
    throw new Error(`FC_SEED must be an integer, got "${raw}"`);
  }
  return seed;
}

/** @param {typeof import('fast-check')} fc */
function configureFastCheck(fc) {
  const seed = parseSeed(process.env.FC_SEED);
  fc.configureGlobal({
    numRuns: NUM_RUNS,
    verbose: fc.VerbosityLevel.Verbose,
    ...(seed === undefined ? {} : { seed }),
    reporter(runDetails) {
      if (!runDetails.failed) return;
      // The assertion that failed (fast-check keeps it as errorInstance; without this line
      // only the counterexample is printed, not why it failed).
      const cause = runDetails.errorInstance;
      const error = cause instanceof Error ? cause.message : String(cause);
      console.error(
        [
          '[fast-check] property failed',
          `  seed: ${runDetails.seed}`,
          `  path: ${runDetails.counterexamplePath ?? '(none)'}`,
          `  counterexample: ${fc.stringify(runDetails.counterexample)}`,
          `  error: ${error}`,
          `  reproduce: FC_SEED=${runDetails.seed} (or fc.assert(..., { seed, path, endOnFailure: true }))`,
        ].join('\n'),
      );
      throw new Error(fc.defaultReportMessage(runDetails) ?? 'Property failed', { cause });
    },
  });
}

module.exports = { NUM_RUNS, configureFastCheck };
