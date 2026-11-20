// Outcome_Rules (design 3.5.5; Req 8.9, 8.12, 14.8).
//
// The expected outcome of a TestCase depends only on its category and the seed contract.
// No AI field, note or payload is an input. A category without a contract rule gets the
// default expectation "no server error" (Req 8.12).
import type { ExpectedOutcome, TestCategory } from '@sanitarium/contracts';

/** The part of a seed the Outcome_Rules read. The contract may lack categories. */
export interface OutcomeContractSource {
  readonly contract: Readonly<Partial<Record<TestCategory, Readonly<ExpectedOutcome>>>>;
}

/** Fresh copy, so callers never hold a reference into (frozen) seed data. */
function copy(outcome: Readonly<ExpectedOutcome>): ExpectedOutcome {
  return outcome.kind === 'REJECT_CLIENT_ERROR'
    ? { kind: 'REJECT_CLIENT_ERROR', statusMin: 400, statusMax: 499 }
    : { kind: 'NO_SERVER_ERROR' };
}

export function expectedFor(category: TestCategory, seed: OutcomeContractSource): ExpectedOutcome {
  if (Object.hasOwn(seed.contract, category)) {
    const rule = seed.contract[category];
    if (rule !== undefined) return copy(rule);
  }
  return { kind: 'NO_SERVER_ERROR' };
}
