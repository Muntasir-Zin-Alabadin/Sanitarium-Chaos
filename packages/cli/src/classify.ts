// Pure, deterministic classification of one response.
//
// Uses only the status code and the expected outcome. Every adversarial payload
// is expected to be rejected by the client-error range (4xx):
//   - status >= 500          UNEXPECTED_CRASH (unhandled server error observed)
//   - 400-499                VALID_REJECTION
//   - 200-299                SUSPICIOUS_ACCEPTANCE for MASS_ASSIGNMENT and
//                            SQL_CANARY, IMPROPER_VALIDATION for the rest
//   - anything else (1xx/3xx) IMPROPER_VALIDATION
// The baseline is expected to succeed (2xx).

import type { Category } from './categories.js';

export type Classification =
  'UNEXPECTED_CRASH' | 'VALID_REJECTION' | 'SUSPICIOUS_ACCEPTANCE' | 'IMPROPER_VALIDATION';

/** Note shown on the baseline row when the valid request did not succeed. */
export const BASELINE_FAILED = 'BASELINE FAILED';

/** Categories whose acceptance points to a potential security issue, not only weak validation. */
const SUSPICIOUS_WHEN_ACCEPTED: ReadonlySet<Category> = new Set<Category>([
  'MASS_ASSIGNMENT',
  'SQL_CANARY',
]);

/** Classify the response to one adversarial payload of `category`. */
export function classify(status: number, category: Category): Classification {
  if (status >= 500) return 'UNEXPECTED_CRASH';
  if (status >= 400) return 'VALID_REJECTION';
  if (status >= 200 && status < 300) {
    return SUSPICIOUS_WHEN_ACCEPTED.has(category) ? 'SUSPICIOUS_ACCEPTANCE' : 'IMPROPER_VALIDATION';
  }
  return 'IMPROPER_VALIDATION';
}

/** The baseline is VALID_REJECTION-class (as expected) only when it returned 2xx. */
export function classifyBaseline(status: number): {
  classification: Classification | null;
  note: string | null;
} {
  return status >= 200 && status < 300
    ? { classification: 'VALID_REJECTION', note: null }
    : { classification: null, note: BASELINE_FAILED };
}
