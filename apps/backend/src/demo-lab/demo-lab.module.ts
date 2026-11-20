import { Module } from '@nestjs/common';
import { DemoLabExecutor } from './demo-lab.executor';
import { SeedRegistry } from './seed-registry';

/** Demo_Lab seed definitions and the in-process executor. No HTTP routes (D-13). */
@Module({
  providers: [SeedRegistry, DemoLabExecutor],
  exports: [SeedRegistry, DemoLabExecutor],
})
export class DemoLabModule {}
