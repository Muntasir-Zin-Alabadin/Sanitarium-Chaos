// Fallback_Generator (design 3.7.6; Req 8.3, 8.8, 9.7).
//
// `fallbackTests(seed, examinationId)` is pure and deterministic: the nine
// `seed.fallbackPayloads` in fixed category order, with name, purpose and concern from the
// template table, the Outcome_Rules expectation, ids from uuid v5 of
// `examinationId:category`, and no `aiNote`. Payloads are deep copies, so no TestCase shares
// a reference with the baseline or the (frozen) seed.
//
// The `{field}` of a name is derived from the payload schema: for MISSING_REQUIRED the first
// baseline key absent from the payload, otherwise the first payload key that is new or
// differs from the baseline.
import { TestCategory, type JsonObject, type TestCase } from '@sanitarium/contracts';

import type { ReadonlyJsonValue } from '../execution/executor.port';
import { canonicalJson } from './canonical-json';
import { cloneJsonObject } from './clone-json';
import { expectedFor, type OutcomeContractSource } from './outcome-rules';
import { TEST_CASE_ID_NAMESPACE, uuidV5 } from './uuid-v5';

type ReadonlyJsonObject = { readonly [key: string]: ReadonlyJsonValue };

/** The part of a seed the generators read. */
export interface GenerationSeed extends OutcomeContractSource {
  readonly baselinePayload: ReadonlyJsonObject;
  readonly fallbackPayloads: { readonly [C in TestCategory]: ReadonlyJsonObject };
}

interface Template {
  readonly name: string; // `{field}` is replaced
  readonly purpose: string;
  readonly concern: string;
}

export const FALLBACK_TEMPLATES: Readonly<Record<TestCategory, Template>> = {
  MISSING_REQUIRED: {
    name: 'Missing {field}',
    purpose: 'Omit a required field',
    concern: 'Required-field validation',
  },
  NULL_VALUE: {
    name: 'Null {field}',
    purpose: 'Send null for a required field',
    concern: 'Null handling',
  },
  TYPE_MISMATCH: {
    name: 'Wrong type for {field}',
    purpose: 'Send wrong JSON type',
    concern: 'Type validation',
  },
  NEGATIVE_VALUE: {
    name: 'Negative {field}',
    purpose: 'Send a negative number',
    concern: 'Range validation',
  },
  BOUNDARY_VALUE: {
    name: 'Boundary {field}',
    purpose: 'Send the first out-of-range or edge value',
    concern: 'Boundary validation',
  },
  NESTED_OBJECT: {
    name: 'Nested object in {field}',
    purpose: 'Replace or add a nested object',
    concern: 'Operator or structure injection',
  },
  OVERSIZED_INPUT: {
    name: 'Oversized {field}',
    purpose: '2048 characters',
    concern: 'Size limits',
  },
  MASS_ASSIGNMENT: {
    name: 'Privileged property',
    purpose: 'Add privileged-looking keys',
    concern: 'Mass assignment',
  },
  SQL_CANARY: {
    name: 'SQL canary in {field}',
    purpose: 'Inert canary string',
    concern: 'Injection handling (inert in the Demo_Lab)',
  },
};

const NAME_MAX = 80;

/** The field a fallback payload exercises, derived from the payload and the baseline. */
export function fallbackField(
  category: TestCategory,
  payload: ReadonlyJsonObject,
  baseline: ReadonlyJsonObject,
): string {
  if (category === 'MISSING_REQUIRED') {
    const missing = Object.keys(baseline).find((key) => !Object.hasOwn(payload, key));
    if (missing !== undefined) return missing;
  }
  const changed = Object.keys(payload).find(
    (key) =>
      !Object.hasOwn(baseline, key) || canonicalJson(payload[key]) !== canonicalJson(baseline[key]),
  );
  return changed ?? 'payload';
}

export function testCaseId(examinationId: string, discriminator: string): string {
  return uuidV5(`${examinationId}:${discriminator}`, TEST_CASE_ID_NAMESPACE);
}

/** One fallback TestCase for a category; `ordinal` is its position in the final set. */
export function fallbackTestCase(
  seed: GenerationSeed,
  examinationId: string,
  category: TestCategory,
  ordinal: number,
): TestCase {
  const template = FALLBACK_TEMPLATES[category];
  const source = seed.fallbackPayloads[category];
  const field = fallbackField(category, source, seed.baselinePayload);
  const payload: JsonObject = cloneJsonObject(source);
  return {
    id: testCaseId(examinationId, category),
    ordinal,
    name: template.name.replace('{field}', field).slice(0, NAME_MAX),
    category,
    payload,
    purpose: template.purpose,
    securityConcern: template.concern,
    expectedOutcome: expectedFor(category, seed),
    source: 'DETERMINISTIC_FALLBACK',
  };
}

/** The nine deterministic TestCases, one per category, in fixed category order. */
export function fallbackTests(seed: GenerationSeed, examinationId: string): TestCase[] {
  return TestCategory.options.map((category, index) =>
    fallbackTestCase(seed, examinationId, category, index + 1),
  );
}
