// TestGenerator (design 3.7; Req 8, 9.4, 9.5). There is no Gemini gateway yet (tasks 4.6,
// 4.7), so every generation is the deterministic fallback with reason NOT_CONFIGURED. Once
// the gateway exists, its raw output goes through `acceptAiTests`.
import { Injectable } from '@nestjs/common';

import type { GenerationResult } from './accept-ai-tests';
import { fallbackTests, type GenerationSeed } from './fallback-generator';

export interface GenerationContext {
  readonly seed: GenerationSeed;
  readonly examinationId: string;
}

@Injectable()
export class TestGenerator {
  /** Async port: the Gemini path (Phase 4) awaits the gateway. */
  generate(context: GenerationContext): Promise<GenerationResult> {
    return Promise.resolve({
      testCases: fallbackTests(context.seed, context.examinationId),
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: 'NOT_CONFIGURED',
      discards: [],
    });
  }
}
