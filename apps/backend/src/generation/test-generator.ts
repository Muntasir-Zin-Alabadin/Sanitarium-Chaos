// TestGenerator (task 4.7; design 3.7.3, 3.7.4, 3.7.5; Req 8.1, 8.11, 9.4 to 9.6, 9.8, 9.10,
// 10.1, 10.5, 10.6, 38.5).
//
// One Gemini attempt per Examination, then the deterministic fallback on any failure:
//   1. No key configured: NOT_CONFIGURED, no budget consumed, no call.
//   2. `remainingMs() < GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS`: TIME_BUDGET, no budget
//      consumed, no call (the reserve keeps execution and persistence from being starved).
//   3. `GeminiBudget.tryConsume()` right before the call. Zero rows: RATE_LIMIT, no call. The
//      count is never refunded. A database error here is treated as a provider failure
//      (PROVIDER_ERROR), since every Gemini failure must end in the fallback.
//   4. The gateway call with the Examination signal. A failure outcome keeps its reason.
//   5. `acceptAiTests` validates the untrusted output (INVALID_OUTPUT, discards, top-up,
//      per-case source, AI_GENERATED or MIXED).
// `generate` never throws: a Gemini failure is never an HTTP error (Req 9.4). The prompt is
// built from the Sanitized_Copy only (`testGenerationInput` runs the Redactor). Logs carry
// the outcome category and counts only, never prompts, payloads or responses.
import { Inject, Injectable } from '@nestjs/common';
import type { FallbackReason } from '@sanitarium/contracts';
import type { Logger } from 'pino';

import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { GeminiBudget } from '../gemini/gemini-budget';
import { GEMINI_GATEWAY, type GeminiGateway } from '../gemini/gemini-gateway.port';
import { testGenerationInput } from '../gemini/prompt-builder';
import { ROOT_LOGGER } from '../logging/logging.module';
import { acceptAiTests, type GenerationResult } from './accept-ai-tests';
import { fallbackTests, type GenerationSeed } from './fallback-generator';

/** Seed facts a test-generation prompt carries (design 3.7.2 step 1). */
export interface PromptSeed extends GenerationSeed {
  readonly label: string;
  readonly method: string;
}

export interface GenerationContext {
  readonly seed: PromptSeed;
  readonly examinationId: string;
  /** Examination signal (EXAM_MAX_MS deadline or lost lease). */
  readonly signal?: AbortSignal;
  /** Milliseconds left until EXAM_MAX_MS. Absent means the full EXAM_MAX_MS is left. */
  readonly remainingMs?: () => number;
}

export type GenerationBudget = Pick<GeminiBudget, 'tryConsume'>;
export type GenerationConfig = Pick<
  AppConfig,
  'GEMINI_TIMEOUT_MS' | 'EXEC_RESERVE_MS' | 'EXAM_MAX_MS'
>;

@Injectable()
export class TestGenerator {
  constructor(
    @Inject(GEMINI_GATEWAY) private readonly gateway: GeminiGateway,
    @Inject(GeminiBudget) private readonly budget: GenerationBudget,
    @Inject(APP_CONFIG) private readonly config: GenerationConfig,
    @Inject(ROOT_LOGGER) private readonly logger: Pick<Logger, 'info'>,
  ) {}

  async generate(context: GenerationContext): Promise<GenerationResult> {
    let result: GenerationResult;
    try {
      result = await this.tryGemini(context);
    } catch {
      result = this.fallback(context, 'PROVIDER_ERROR');
    }
    this.logger.info(
      {
        generation: {
          source: result.source,
          reason: result.fallbackReason,
          cases: result.testCases.length,
          discards: result.discards.length,
        },
      },
      'generation.done',
    );
    return result;
  }

  private async tryGemini(context: GenerationContext): Promise<GenerationResult> {
    if (!this.gateway.configured) return this.fallback(context, 'NOT_CONFIGURED');

    const remaining = context.remainingMs?.() ?? this.config.EXAM_MAX_MS;
    if (remaining < this.config.GEMINI_TIMEOUT_MS + this.config.EXEC_RESERVE_MS) {
      return this.fallback(context, 'TIME_BUDGET');
    }

    const admission = await this.budget.tryConsume();
    if (!admission.admitted) return this.fallback(context, admission.reason);

    const { seed } = context;
    const input = testGenerationInput({
      label: seed.label,
      method: seed.method,
      baselinePayload: seed.baselinePayload,
    });
    const outcome = await this.gateway.generateTests(
      input,
      context.signal === undefined ? undefined : { signal: context.signal },
    );
    if (!outcome.ok) return this.fallback(context, outcome.reason);
    try {
      return acceptAiTests(outcome.value, seed, context.examinationId);
    } catch {
      return this.fallback(context, 'INVALID_OUTPUT'); // defensive: acceptAiTests is total
    }
  }

  private fallback(context: GenerationContext, reason: FallbackReason): GenerationResult {
    return {
      testCases: fallbackTests(context.seed, context.examinationId),
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: reason,
      discards: [],
    };
  }
}
