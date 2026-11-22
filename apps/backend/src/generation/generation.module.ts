import { Module } from '@nestjs/common';

import { GeminiBudgetModule } from '../gemini/gemini-budget';
import { GeminiModule } from '../gemini/gemini.module';
import { TestGenerator } from './test-generator';

/** Test generation: Gemini behind the budget and time rules, else the deterministic fallback. */
@Module({
  imports: [GeminiModule, GeminiBudgetModule],
  providers: [TestGenerator],
  exports: [TestGenerator],
})
export class GenerationModule {}
