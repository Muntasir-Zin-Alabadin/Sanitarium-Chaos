// Pure adversarial payload generator.
//
// Given a baseline request body (a JSON object), derive one adversarial payload
// per category. Everything here is a pure function of its inputs: no I/O, no
// clock, no randomness. The same baseline always yields the same payloads.

import { CATEGORIES, type Category } from './categories.js';

/** A JSON object body. The baseline and every derived payload is one of these. */
export type Body = Record<string, unknown>;

/** One generated adversarial payload with the category that produced it. */
export interface AdversarialPayload {
  readonly category: Category;
  readonly body: Body;
}

/** Length (in characters) of the string used by the OVERSIZED_INPUT payload (about 10 KB). */
export const OVERSIZED_LENGTH = 10_240;

/** Mass-assignment keys an endpoint should never accept from the request body. */
const MASS_ASSIGNMENT_FIELDS: Body = { isAdmin: true, role: 'admin' };

/** Inert SQL canary string. It is never executed; it only probes input handling. */
export const SQL_CANARY = "' OR '1'='1";

/**
 * The first field name of the baseline body, used as the target for
 * single-field mutations. Falls back to a synthetic field when the baseline is
 * empty so every category still produces a distinct payload.
 */
function targetField(baseline: Body): string {
  const keys = Object.keys(baseline);
  return keys.length > 0 ? (keys[0] as string) : 'field';
}

/** Shallow copy of the baseline so mutations never touch the caller's object. */
function clone(baseline: Body): Body {
  return { ...baseline };
}

/** MISSING_REQUIRED: drop the first field (or send an empty body when none exist). */
function missingRequired(baseline: Body): Body {
  const copy = clone(baseline);
  const field = targetField(baseline);
  if (Object.hasOwn(copy, field)) {
    delete copy[field];
  }
  return copy;
}

/** NULL_VALUE: set the first field to null. */
function nullValue(baseline: Body): Body {
  const copy = clone(baseline);
  copy[targetField(baseline)] = null;
  return copy;
}

/** TYPE_MISMATCH: replace the first field with a value of a different JSON type. */
function typeMismatch(baseline: Body): Body {
  const copy = clone(baseline);
  const field = targetField(baseline);
  const current = copy[field];
  // Swap to a type the field almost certainly is not: numbers/booleans become a
  // string, everything else becomes a number.
  copy[field] =
    typeof current === 'string' || typeof current === 'boolean' ? 12345 : 'not-a-number';
  return copy;
}

/** NEGATIVE_VALUE: set the first field to a negative number. */
function negativeValue(baseline: Body): Body {
  const copy = clone(baseline);
  copy[targetField(baseline)] = -1;
  return copy;
}

/** BOUNDARY_VALUE: set the first field to a large boundary integer. */
function boundaryValue(baseline: Body): Body {
  const copy = clone(baseline);
  copy[targetField(baseline)] = Number.MAX_SAFE_INTEGER;
  return copy;
}

/** NESTED_OBJECT: replace the first field with an unexpected nested object. */
function nestedObject(baseline: Body): Body {
  const copy = clone(baseline);
  copy[targetField(baseline)] = { nested: { deep: { value: 1 } } };
  return copy;
}

/** OVERSIZED_INPUT: set the first field to a very long string (about 10 KB). */
function oversizedInput(baseline: Body): Body {
  const copy = clone(baseline);
  copy[targetField(baseline)] = 'A'.repeat(OVERSIZED_LENGTH);
  return copy;
}

/** MASS_ASSIGNMENT: add privileged fields the endpoint should ignore. */
function massAssignment(baseline: Body): Body {
  return { ...clone(baseline), ...MASS_ASSIGNMENT_FIELDS };
}

/** SQL_CANARY: set the first field to an inert SQL-injection probe string. */
function sqlCanary(baseline: Body): Body {
  const copy = clone(baseline);
  copy[targetField(baseline)] = SQL_CANARY;
  return copy;
}

const GENERATORS: Record<Category, (baseline: Body) => Body> = {
  MISSING_REQUIRED: missingRequired,
  NULL_VALUE: nullValue,
  TYPE_MISMATCH: typeMismatch,
  NEGATIVE_VALUE: negativeValue,
  BOUNDARY_VALUE: boundaryValue,
  NESTED_OBJECT: nestedObject,
  OVERSIZED_INPUT: oversizedInput,
  MASS_ASSIGNMENT: massAssignment,
  SQL_CANARY: sqlCanary,
};

/**
 * Derive the nine adversarial payloads from a baseline body, in category order.
 * Pure: the baseline object is never mutated.
 */
export function generatePayloads(baseline: Body): AdversarialPayload[] {
  return CATEGORIES.map((category) => ({
    category,
    body: GENERATORS[category](baseline),
  }));
}
