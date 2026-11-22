// Test support: a TestGenerator without a database. Excluded from the build.
import type { GeminiAdmission } from '../gemini/gemini-budget';
import type { GeminiGateway } from '../gemini/gemini-gateway.port';
import { NotConfiguredGeminiGateway } from '../gemini/genai-gateway';
import { TestGenerator, type GenerationBudget, type GenerationConfig } from './test-generator';

export const GENERATION_TEST_CONFIG: GenerationConfig = {
  GEMINI_TIMEOUT_MS: 12_000,
  EXEC_RESERVE_MS: 15_000,
  EXAM_MAX_MS: 90_000,
};

/** In-memory budget: admits `capacity` calls, then RATE_LIMIT; counts every consume. */
export class CountingBudget implements GenerationBudget {
  consumed = 0;
  constructor(private readonly capacity: number = Number.POSITIVE_INFINITY) {}

  tryConsume(): Promise<GeminiAdmission> {
    this.consumed += 1;
    if (this.consumed > this.capacity) {
      return Promise.resolve({ admitted: false, reason: 'RATE_LIMIT' });
    }
    return Promise.resolve({
      admitted: true,
      dayKey: '2026-12-01',
      minuteKey: '2026-12-01T00:00',
      dayCount: this.consumed,
      minuteCount: this.consumed,
    });
  }
}

const silent = { info: () => undefined };

export function testGenerator(
  gateway: GeminiGateway = new NotConfiguredGeminiGateway(),
  budget: GenerationBudget = new CountingBudget(),
  config: GenerationConfig = GENERATION_TEST_CONFIG,
): TestGenerator {
  return new TestGenerator(gateway, budget, config, silent);
}

/** Prompt facts for synthetic seeds that carry no label or method. */
export const SYNTHETIC_PROMPT_FACTS = { label: 'Synthetic patient', method: 'POST' } as const;
