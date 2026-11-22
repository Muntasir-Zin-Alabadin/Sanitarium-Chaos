// Executor port (design 3.5.2; Req 11.1, 11.3, 11.7). DemoLabExecutor is the only P0
// implementation. Target, method and headers come from the stored Patient only (Req 10.4);
// a request carries the payload and nothing else from a TestCase.
import {
  ExecutionResult,
  type ExecutionKind,
  type ExecutorKind,
  type JsonPrimitive,
  type SeedKey,
} from '@sanitarium/contracts';
import type { z } from 'zod';

/** The stored Patient fields an executor may use. */
export interface PatientRef {
  readonly id: string;
  readonly seedKey: SeedKey;
}

export interface ExecutionRequest {
  readonly sessionId: string;
  readonly patient: PatientRef;
  readonly kind: ExecutionKind;
  readonly testCaseId?: string;
  /**
   * The request body. Any JSON value is accepted (design 3.5.2 types it as a JSON object;
   * the executor is total over every JSON value, Property 14). Never mutated.
   */
  readonly payload: ReadonlyJsonValue;
}

/**
 * The ExecutionRequest of one TestCase (Req 10.2 to 10.4). Target, method and headers are
 * never taken from the TestCase: the executor derives them from the stored Patient, and the
 * TestCase contributes its id and payload only.
 */
export function adversarialRequest(
  sessionId: string,
  patient: PatientRef,
  testCase: { readonly id: string; readonly payload: ReadonlyJsonValue },
): ExecutionRequest {
  return {
    sessionId,
    patient: { id: patient.id, seedKey: patient.seedKey },
    kind: 'ADVERSARIAL',
    testCaseId: testCase.id,
    payload: testCase.payload,
  };
}

/** A JSON value that may be (deeply) readonly, such as frozen seed data. */
export type ReadonlyJsonValue =
  JsonPrimitive | readonly ReadonlyJsonValue[] | { readonly [key: string]: ReadonlyJsonValue };

/** An ExecutionResult before persistence assigns its ids and creation time. */
export const ExecutionResultDraft = ExecutionResult.omit({
  id: true,
  examinationId: true,
  testCaseId: true,
  createdAt: true,
});
export type ExecutionResultDraft = z.infer<typeof ExecutionResultDraft>;

export interface ExecutionContext {
  /** Cooperative cancellation (Examination and job deadlines). */
  readonly signal: AbortSignal;
}

export interface Executor {
  readonly kind: ExecutorKind;
  /** Never throws for simulated faults; a simulated Flatline is a result with `flatline`. */
  execute(request: ExecutionRequest, context: ExecutionContext): Promise<ExecutionResultDraft>;
}
