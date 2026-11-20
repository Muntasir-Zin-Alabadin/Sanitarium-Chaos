import { Module } from '@nestjs/common';
import { SeedRegistry } from './seed-registry';

/** Demo_Lab seed definitions. No HTTP routes (D-13). */
@Module({
  providers: [SeedRegistry],
  exports: [SeedRegistry],
})
export class DemoLabModule {}
