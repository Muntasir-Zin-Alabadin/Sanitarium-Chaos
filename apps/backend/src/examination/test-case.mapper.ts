// Persistence mapping of TestCases (design 3.5.2, 5.2). The write side stores the given
// object's payload as is: an own `__proto__` key must survive for exact replay (Verify Cure,
// Property 9), and a Zod parse copy would drop it. Prisma's Json serializer also drops it,
// so writers follow `createMany` with `exactPayloadStatement`. The read side returns contract-shaped
// objects; the enclosing view is parsed with its strict contracts schema.
import type { TestCase } from '@sanitarium/contracts';

import type { Prisma, PrismaClient } from '../generated/prisma/client';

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

/**
 * Rewrites the stored payloads from their `JSON.stringify` text, which keeps own `__proto__`
 * keys. Prisma's Json input serializer drops an own `__proto__` key (found by Property 9,
 * task 2.26), so `createMany` alone does not store the Original_Payload exactly. Run it in
 * the same transaction, right after the `createMany` of `testCaseData` rows.
 */
export function exactPayloadStatement(
  client: Pick<PrismaClient, '$executeRaw'>,
  testCases: readonly Pick<TestCase, 'id' | 'payload'>[],
): Prisma.PrismaPromise<number> {
  const ids = testCases.map((tc) => tc.id);
  const payloads = testCases.map((tc) => JSON.stringify(tc.payload));
  return client.$executeRaw`
    UPDATE test_case AS t SET payload = v.payload::jsonb
    FROM unnest(${ids}::uuid[], ${payloads}::text[]) AS v(id, payload)
    WHERE t.id = v.id`;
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
