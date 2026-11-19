import { type DynamicModule, Module } from '@nestjs/common';
import type { DestinationStream } from 'pino';
import { AppController } from './app.controller';
import { type AppConfig, AppConfigModule } from './config/app-config';
import { HealthModule } from './health/health.module';
import { createRootLogger } from './logging/logger';
import { AppLoggingModule } from './logging/logging.module';
import { PrismaModule } from './prisma/prisma.service';

export interface AppModuleOptions {
  /** Log destination. Defaults to stdout. Tests pass a capture stream. */
  readonly logDestination?: DestinationStream;
}

@Module({})
export class AppModule {
  /** Root module wired with the validated config (validated in main.ts before Nest starts). */
  static forRoot(config: AppConfig, options: AppModuleOptions = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(config),
        AppLoggingModule.forRoot(createRootLogger(config, options.logDestination)),
        PrismaModule.forRoot(),
        HealthModule,
      ],
      controllers: [AppController],
    };
  }
}
