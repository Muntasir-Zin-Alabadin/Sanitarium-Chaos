// AutopsyGenerator (task 4.9; design 3.7.2, 3.7.4, 3.7.5, 3.7.7; Req 9.5, 9.8, 15.1, 15.2,
// 15.5, 15.10, 15.11, 15.12).
//
// One Gemini attempt per Autopsy, then the rule-based report on any failure:
//   1. No key configured: NOT_CONFIGURED, no budget consumed, no call.
//   2. `remainingMs() < GEMINI_TIMEOUT_MS` (the AUTOPSY_MAX_MS deadline is too close):
//      TIME_BUDGET, no budget consumed, no call (Req 15.10).
//   3. `GeminiBudget.tryConsume()` right before the call. Zero rows: RATE_LIMIT, no call. The
//      count is never refunded. A database error here is a PROVIDER_ERROR fallback.
//   4. The gateway call with the Autopsy deadline signal. A failure keeps its reason.
//   5. The untrusted output is parsed with the strict `RawAutopsy` schema and the merged
//      report with the strict AutopsyReport contract (16 KB). Any failure: INVALID_OUTPUT.
//
// What the model may supply: the prose fields only (probable root cause, interpretation,
// remediation, forensic commentary), passed through the Redactor before storage. Severity
// and confidence stay those of the Classifier rule, the evidence list stays the recorded
// evidence, and the code example stays the one built from the stored source context, so
// the model can never mark its own code as an exact patch (Req 15.3, 15.4, 14.4).
//
// The prompt is built from the Sanitized_Copy only: the whole evidence object, including
// the triggering payload, goes through the Redactor (Req 15.1, 16.2). `generate` never
// throws; a Gemini failure is never an HTTP error. Logs carry the outcome category only.
import { Inject, Injectable } from '@nestjs/common';
import {
  AutopsyReport,
  type FallbackReason,
  type FindingActual,
  type JsonObject,
  type JsonValue,
} from '@sanitarium/contracts';
import type { Logger } from 'pino';
import { z } from 'zod';

import { APP_CONFIG, type AppConfig } from '../config/app-config';
import type { ReadonlyJsonValue } from '../execution/executor.port';
import { GeminiBudget } from '../gemini/gemini-budget';
import { GEMINI_GATEWAY, type GeminiGateway } from '../gemini/gemini-gateway.port';
import type { PromptInput } from '../gemini/prompt-builder';
import { cloneJson } from '../generation/clone-json';
import { ROOT_LOGGER } from '../logging/logging.module';
import { redactor } from '../redaction/redactor';
import { type AutopsyInput, deterministicAutopsy } from './deterministic-autopsy';

/** Strict schema of the model output (design 3.7.7 without the server-set source fields). */
export const RawAutopsy = z
  .object({
    probableRootCause: z.string().max(600),
    evidence: z.array(z.string().max(300)).max(6),
    interpretation: z.string().max(800),
    severity: z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH']),
    confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
    remediation: z.string().max(800),
    codeExample: z
      .object({
        before: z.string().max(2000),
        after: z.string().max(2000),
        isExactPatch: z.boolean(),
      })
      .strict()
      .optional(),
    forensicCommentary: z.string().max(400),
  })
  .strict();

/** Everything an Autopsy needs: the rule-based input plus the prompt evidence. */
export interface AutopsyGenerationInput extends Omit<AutopsyInput, 'fallbackReason'> {
  readonly patientLabel: string;
  readonly method: string;
  readonly testName: string;
  /** Original_Payload of the triggering TestCase. Only its Sanitized_Copy leaves here. */
  readonly payload: ReadonlyJsonValue;
  readonly actual: FindingActual;
}

export interface AutopsyGenerationContext {
  /** Aborted when the AUTOPSY_MAX_MS deadline passes. */
  readonly signal?: AbortSignal;
  /** Milliseconds left until AUTOPSY_MAX_MS. Absent means the full AUTOPSY_MAX_MS is left. */
  readonly remainingMs?: () => number;
}

export type AutopsyBudget = Pick<GeminiBudget, 'tryConsume'>;
export type AutopsyGenerationConfig = Pick<AppConfig, 'GEMINI_TIMEOUT_MS' | 'AUTOPSY_MAX_MS'>;

/** Sanitized Autopsy evidence for the prompt (design 3.7.2 step 1, Req 15.1). */
export function autopsyPromptInput(input: AutopsyGenerationInput): PromptInput {
  const { finding } = input;
  const data: JsonObject = {
    patient: input.patientLabel,
    method: input.method,
    test: { name: input.testName, category: input.category },
    payload: cloneJson(input.payload),
    expected: finding.expected as unknown as JsonValue,
    observed: {
      status: input.actual.status,
      flatline: input.flatline,
      bodyExcerpt: input.actual.bodyExcerpt,
    },
    stackTrace: input.stackTrace,
    finding: {
      failureClass: finding.failureClass,
      ruleId: finding.ruleId,
      severity: finding.severity,
      confidence: finding.confidence,
      justification: finding.justification,
      deterministicObservation: finding.deterministicObservation,
      isPrimary: finding.isPrimary,
    },
    sourceContext:
      input.sourceContext === null
        ? null
        : {
            fileName: input.sourceContext.fileName,
            language: input.sourceContext.language,
            before: input.sourceContext.before,
            after: input.sourceContext.after,
          },
  };
  return { kind: 'AUTOPSY', data: redactor.sanitize<JsonObject>(data) };
}

/**
 * The AI report: the model's prose fields (redacted) over the rule-based report. Null when
 * the output fails the strict schema or the merged report fails the stored contract.
 */
export function acceptAiAutopsy(raw: unknown, ruleBased: AutopsyReport): AutopsyReport | null {
  const parsed = RawAutopsy.safeParse(raw);
  if (!parsed.success) return null;
  const ai = parsed.data;
  const merged = AutopsyReport.safeParse({
    ...ruleBased,
    probableRootCause: redactor.sanitizeText(ai.probableRootCause),
    interpretation: redactor.sanitizeText(ai.interpretation),
    remediation: redactor.sanitizeText(ai.remediation),
    forensicCommentary: redactor.sanitizeText(ai.forensicCommentary),
    source: 'AI_GENERATED',
    fallbackReason: null,
  });
  return merged.success ? merged.data : null;
}

@Injectable()
export class AutopsyGenerator {
  constructor(
    @Inject(GEMINI_GATEWAY) private readonly gateway: GeminiGateway,
    @Inject(GeminiBudget) private readonly budget: AutopsyBudget,
    @Inject(APP_CONFIG) private readonly config: AutopsyGenerationConfig,
    @Inject(ROOT_LOGGER) private readonly logger: Pick<Logger, 'info'>,
  ) {}

  async generate(
    input: AutopsyGenerationInput,
    context: AutopsyGenerationContext = {},
  ): Promise<AutopsyReport> {
    let report: AutopsyReport;
    try {
      report = await this.tryGemini(input, context);
    } catch {
      report = this.fallback(input, 'PROVIDER_ERROR');
    }
    this.logger.info(
      { autopsy: { source: report.source, reason: report.fallbackReason } },
      'autopsy.generated',
    );
    return report;
  }

  private async tryGemini(
    input: AutopsyGenerationInput,
    context: AutopsyGenerationContext,
  ): Promise<AutopsyReport> {
    if (!this.gateway.configured) return this.fallback(input, 'NOT_CONFIGURED');

    const remaining = context.remainingMs?.() ?? this.config.AUTOPSY_MAX_MS;
    if (remaining < this.config.GEMINI_TIMEOUT_MS) return this.fallback(input, 'TIME_BUDGET');

    const admission = await this.budget.tryConsume();
    if (!admission.admitted) return this.fallback(input, admission.reason);

    const outcome = await this.gateway.generateAutopsy(
      autopsyPromptInput(input),
      context.signal === undefined ? undefined : { signal: context.signal },
    );
    if (!outcome.ok) return this.fallback(input, outcome.reason);
    return (
      acceptAiAutopsy(outcome.value, this.fallback(input, 'INVALID_OUTPUT')) ??
      this.fallback(input, 'INVALID_OUTPUT')
    );
  }

  private fallback(input: AutopsyGenerationInput, reason: FallbackReason): AutopsyReport {
    return deterministicAutopsy({ ...input, fallbackReason: reason });
  }
}
