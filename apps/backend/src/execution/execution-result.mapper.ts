// Persistence mapping of ExecutionResults (design 3.5.2, 5.2). The executor returns a draft;
// the caller adds the owning ids here, and the stored row maps back to the contract shape.
// Execution_Mode and executor kind come from the draft's meta, which the executor class
// sets itself (Req 37.2), never from configuration.
import type { ExecutionKind } from '@sanitarium/contracts';

import type { Prisma } from '../generated/prisma/client';
import type { ExecutionResultDraft } from './executor.port';

export interface ExecutionResultOwner {
  readonly sessionId: string;
  readonly patientId: string;
  readonly examinationId?: string | null;
  readonly testCaseId?: string | null;
  readonly verificationId?: string | null;
}

/** Row data for `executionResult.create` from a draft and its owners. */
export function executionResultData(
  draft: ExecutionResultDraft,
  owner: ExecutionResultOwner,
): Prisma.ExecutionResultUncheckedCreateInput {
  return {
    sessionId: owner.sessionId,
    patientId: owner.patientId,
    examinationId: owner.examinationId ?? null,
    testCaseId: owner.testCaseId ?? null,
    verificationId: owner.verificationId ?? null,
    kind: draft.kind,
    status: draft.status,
    body: draft.body,
    bodyTruncated: draft.bodyTruncated,
    headers: { ...draft.headers },
    latencyMs: draft.latencyMs,
    flatline: draft.flatline,
    stackTrace: draft.stackTrace,
    executorKind: draft.meta.executorKind,
    executionMode: draft.meta.executionMode,
    matchedVulnerabilityId: draft.meta.matchedVulnerabilityId,
    treatmentState: draft.meta.treatmentState,
    treatmentVersion: draft.meta.treatmentVersion,
    resetEpoch: draft.meta.resetEpoch,
  };
}

/** The stored columns of one ExecutionResult row. */
export interface ExecutionResultRow {
  readonly id: string;
  readonly examinationId: string | null;
  readonly testCaseId: string | null;
  readonly kind: ExecutionKind;
  readonly status: number;
  readonly body: string;
  readonly bodyTruncated: boolean;
  readonly headers: unknown;
  readonly latencyMs: number;
  readonly flatline: boolean;
  readonly stackTrace: string | null;
  readonly executorKind: string;
  readonly executionMode: string;
  readonly matchedVulnerabilityId: string | null;
  readonly treatmentState: string;
  readonly treatmentVersion: number;
  readonly resetEpoch: number;
  readonly createdAt: Date;
}

/**
 * Contract-shaped object for a stored row. Not parsed here: the enclosing view is parsed
 * with its strict contracts schema before it leaves the Backend.
 */
export function toExecutionResultView(row: ExecutionResultRow): Record<string, unknown> {
  return {
    id: row.id,
    examinationId: row.examinationId,
    testCaseId: row.testCaseId,
    kind: row.kind,
    status: row.status,
    body: row.body,
    bodyTruncated: row.bodyTruncated,
    headers: row.headers,
    latencyMs: row.latencyMs,
    flatline: row.flatline,
    stackTrace: row.stackTrace,
    meta: {
      executorKind: row.executorKind,
      executionMode: row.executionMode,
      matchedVulnerabilityId: row.matchedVulnerabilityId,
      treatmentState: row.treatmentState,
      treatmentVersion: row.treatmentVersion,
      resetEpoch: row.resetEpoch,
    },
    createdAt: row.createdAt.toISOString(),
  };
}
