// Persistence mapping of TestCases (design 3.5.2, 5.2). The write side stores the given
// object's payload as is: an own `__proto__` key must survive for exact replay (Verify Cure,
// Property 9), and a Zod parse copy would drop it. The read side returns contract-shaped
// objects; the enclosing view is parsed with its strict contracts schema.
import type { TestCase } from '@sanitarium/contracts';

import type { Prisma } from '../generated/prisma/client';

export function testCaseData(
  testCase: TestCase,
  owner: { readonly sessionId: string; readonly examinationId: string },
): Prisma.TestCaseCreateManyInput {
  return {
    id: testCase.id,
    sessionId: owner.sessionId,
    examinationId: owner.examinationId,
    ordinal: testCase.ordinal,
    name: testCase.name,
    category: testCase.category,
    payload: testCase.payload as Prisma.InputJsonObject,
    purpose: testCase.purpose,
    securityConcern: testCase.securityConcern,
    expectedOutcome: testCase.expectedOutcome,
    source: testCase.source,
    aiNote: testCase.aiNote ?? null,
  };
}

/** The stored columns of one TestCase row. */
export interface TestCaseRow {
  readonly id: string;
  readonly ordinal: number;
  readonly name: string;
  readonly category: string;
  readonly payload: unknown;
  readonly purpose: string;
  readonly securityConcern: string;
  readonly expectedOutcome: unknown;
  readonly source: string;
  readonly aiNote: string | null;
}

export function toTestCaseView(row: TestCaseRow): Record<string, unknown> {
  return {
    id: row.id,
    ordinal: row.ordinal,
    name: row.name,
    category: row.category,
    payload: row.payload,
    purpose: row.purpose,
    securityConcern: row.securityConcern,
    expectedOutcome: row.expectedOutcome,
    source: row.source,
    ...(row.aiNote === null ? {} : { aiNote: row.aiNote }),
  };
}
