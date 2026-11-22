// DemoLabExecutor (design 3.5.1, 3.5.2; Req 11.1 to 11.3, 12.1 to 12.5, 12.8 to 12.10, 37.1,
// 37.2). Direct service invocation: it reads Treatment_State from the database on every
// call, runs the pure `simulate` in-process and normalizes the result. It opens no socket,
// makes no HTTP request, and no Demo_Lab HTTP route exists (D-13).
import { performance } from 'node:perf_hooks';
import { Injectable } from '@nestjs/common';
import { DEFAULT_LIMITS, type ExecutionMode } from '@sanitarium/contracts';

import type {
  ExecutionContext,
  ExecutionRequest,
  ExecutionResultDraft,
  Executor,
} from '../execution/executor.port';
import { truncateUtf8 } from '../execution/truncate';
import { withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';
import { redactor } from '../redaction/redactor';
import { SeedRegistry } from './seed-registry';
import { simulate } from './sim-engine';

/** Response headers recorded for a Demo_Lab result (allowlist: content-type only). */
const DEMO_LAB_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

/** The Patient has no Treatment_State in this Session (missing or another Session's id). */
export class TreatmentStateNotFoundError extends Error {
  constructor() {
    super('Treatment_State not found for this Patient');
    this.name = 'TreatmentStateNotFoundError';
  }
}

@Injectable()
export class DemoLabExecutor implements Executor {
  readonly kind = 'DEMO_LAB' as const;
  /** Fixed by the class itself, never read from configuration (Req 37.2). */
  readonly executionMode: ExecutionMode = 'DIRECT_SERVICE_INVOCATION';

  constructor(
    private readonly prisma: PrismaService,
    private readonly seeds: SeedRegistry,
  ) {}

  async execute(
    request: ExecutionRequest,
    context: ExecutionContext,
  ): Promise<ExecutionResultDraft> {
    context.signal.throwIfAborted();
    const seed = this.seeds.get(request.patient.seedKey);

    // Req 12.10: read on every execution, so a Treatment change affects the next one.
    const treatment = await withDbRetry(() =>
      this.prisma.treatmentState.findFirst({
        where: { patientId: request.patient.id, sessionId: request.sessionId },
        select: { state: true, version: true, resetEpoch: true },
      }),
    );
    if (treatment === null) throw new TreatmentStateNotFoundError();

    const started = performance.now();
    const outcome = simulate(seed, request.payload, treatment.state);
    const latencyMs = Math.max(0, performance.now() - started);

    const body = truncateUtf8(JSON.stringify(outcome.body), DEFAULT_LIMITS.responseBodyMaxBytes);
    // Req 16.1: a stored stack trace is a Sanitized_Copy. Redact first, then truncate, so
    // a cut can never leave a secret fragment that the Redactor would have matched whole.
    const stackTrace =
      outcome.stackTrace === null
        ? null
        : truncateUtf8(redactor.sanitizeText(outcome.stackTrace), DEFAULT_LIMITS.stackTraceMaxBytes)
            .text;

    return {
      kind: request.kind,
      status: outcome.status,
      body: body.text,
      bodyTruncated: body.truncated,
      headers: { ...DEMO_LAB_HEADERS },
      latencyMs,
      flatline: outcome.flatline,
      stackTrace,
      meta: {
        executorKind: this.kind,
        executionMode: this.executionMode,
        matchedVulnerabilityId: outcome.matchedVulnerabilityId,
        treatmentState: treatment.state,
        treatmentVersion: treatment.version,
        resetEpoch: treatment.resetEpoch,
      },
    };
  }
}
