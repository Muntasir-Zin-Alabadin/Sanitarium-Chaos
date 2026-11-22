import { type DynamicModule, Module } from '@nestjs/common';
import type { DestinationStream } from 'pino';
import { AppController } from './app.controller';
import { type AppConfig, AppConfigModule } from './config/app-config';
import { ExaminationModule } from './examination/examination.module';
import { FindingsModule } from './findings/findings.module';
import { GeminiBudgetModule } from './gemini/gemini-budget';
import { GeminiModule } from './gemini/gemini.module';
import { HealthModule } from './health/health.module';
import { LeaseModule } from './lease/lease.module';
import { RequestWindowModule } from './http/request-window';
import { createRootLogger } from './logging/logger';
import { AppLoggingModule } from './logging/logging.module';
import { PatientsModule } from './patients/patients.module';
import { PrismaModule } from './prisma/prisma.service';
import { SessionModule } from './session/session.module';
import { TreatmentModule } from './treatment/treatment.module';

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
        RequestWindowModule.forRoot(),
        HealthModule,
        LeaseModule,
        GeminiBudgetModule,
        GeminiModule,
        SessionModule,
        PatientsModule,
        ExaminationModule,
        TreatmentModule,
        FindingsModule,
      ],
      controllers: [AppController],
    };
  }
}
