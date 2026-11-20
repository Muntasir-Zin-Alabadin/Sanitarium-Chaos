import { Module } from '@nestjs/common';

import { TestGenerator } from './test-generator';

/** Test generation (fallback only until the Gemini gateway of Phase 4). */
@Module({
  providers: [TestGenerator],
  exports: [TestGenerator],
})
export class GenerationModule {}
