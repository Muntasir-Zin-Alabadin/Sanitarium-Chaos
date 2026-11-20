// Persistence mapping of TestCases (design 3.5.2, 5.2). The write side stores the given
// object's payload as is: an own `__proto__` key must survive for exact replay (Verify Cure,
// Property 9), and a Zod parse copy would drop it. Prisma's Json serializer mishandles it,
// so `createMany` stores a `{}` placeholder and `exactPayloadStatement` writes the payload. The read side returns contract-shaped
// objects; the enclosing view is parsed with its strict contracts schema.
import type { TestCase } from '@sanitarium/contracts';

import type { Prisma, PrismaClient } from '../generated/prisma/client';

/**
 * The `createMany` row of one TestCase. The payload column gets the placeholder `{}`: the
 * payload never passes through Prisma's Json input serializer, which mishandles an own
 * `__proto__` key (it drops `{"__proto__":{}}` and throws a TypeError on
 * `{"__proto__":null}`, found by Property 9). `exactPayloadStatement` writes the payload in
 * the same transaction and must always follow.
 */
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
    payload: {},
    purpose: testCase.purpose,
    securityConcern: testCase.securityConcern,
    expectedOutcome: testCase.expectedOutcome,
    source: testCase.source,
    aiNote: testCase.aiNote ?? null,
  };
}

/**
 * Writes the stored payloads from their `JSON.stringify` text, which keeps own `__proto__`
 * keys. Prisma's Json input serializer mishandles an own `__proto__` key (found by
 * Property 9), so `testCaseData` rows carry a `{}` placeholder. Run it in the same
 * transaction, right after the `createMany` of `testCaseData` rows.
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
