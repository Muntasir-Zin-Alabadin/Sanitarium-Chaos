// Inserts one TestCase, its ExecutionResult and a Finding into an existing Examination, for
// the Verify Cure properties (7 and 9). The payload is written as given (no parse, no copy)
// with the orchestrator's own write path, so own `__proto__` keys survive.
import { randomUUID } from 'node:crypto';
import type { FailureClass, TestCase } from '@sanitarium/contracts';

import { exactPayloadStatement, testCaseData } from '../../src/examination/test-case.mapper';
import type { PrismaClient } from '../../src/generated/prisma/client';

export interface FindingFixture {
  readonly sessionId: string;
  readonly patientId: string;
  readonly examinationId: string;
  /** Unique within the Examination (orchestrator ordinals are 1 to 10). */
  readonly ordinal: number;
  readonly payload: unknown;
  readonly isPrimary: boolean;
  readonly failureClass: FailureClass;
}

export async function insertFinding(
  prisma: PrismaClient,
  f: FindingFixture,
): Promise<{ findingId: string; testCaseId: string }> {
  const owner = { sessionId: f.sessionId, examinationId: f.examinationId };
  // The orchestrator's write path: createMany of testCaseData, then exactPayloadStatement.
  const testCase: TestCase = {
    id: randomUUID(),
    ordinal: f.ordinal,
    name: `Fixture ${f.ordinal}`,
    category: 'NULL_VALUE',
    payload: f.payload as TestCase['payload'],
    purpose: 'Verify Cure property fixture',
    securityConcern: 'Verify Cure property fixture',
    expectedOutcome: { kind: 'NO_SERVER_ERROR' },
    source: 'DETERMINISTIC_FALLBACK',
  };
  await prisma.$transaction([
    prisma.testCase.createMany({ data: [testCaseData(testCase, owner)] }),
    exactPayloadStatement(prisma, [testCase]),
  ]);
  const result = await prisma.executionResult.create({
    data: {
      ...owner,
      patientId: f.patientId,
      testCaseId: testCase.id,
      kind: 'ADVERSARIAL',
      status: 500,
      body: '{"error":"INTERNAL_ERROR"}',
      bodyTruncated: false,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      latencyMs: 1,
      flatline: true,
      stackTrace: null,
      executorKind: 'DEMO_LAB',
      executionMode: 'DIRECT_SERVICE_INVOCATION',
      matchedVulnerabilityId: null,
      treatmentState: 'VULNERABLE',
      treatmentVersion: 0,
      resetEpoch: 0,
    },
    select: { id: true },
  });
  const finding = await prisma.finding.create({
    data: {
      ...owner,
      patientId: f.patientId,
      testCaseId: testCase.id,
      resultId: result.id,
      failureClass: f.failureClass,
      ruleId: 'C1',
      severity: 'HIGH',
      confidence: 'HIGH',
      justification: 'Verify Cure property fixture',
      expected: { kind: 'NO_SERVER_ERROR' },
      actual: { status: 500, bodyExcerpt: '' },
      deterministicObservation: 'Verify Cure property fixture',
      isPrimary: f.isPrimary,
      resetEpoch: 0,
    },
    select: { id: true },
  });
  return { findingId: finding.id, testCaseId: testCase.id };
}
