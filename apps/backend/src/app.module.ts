import { type DynamicModule, Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { type AppConfig, AppConfigModule } from './config/app-config';
import { HealthModule } from './health/health.module';

@Module({})
export class AppModule {
  /** Root module wired with the validated config (validated in main.ts before Nest starts). */
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [AppConfigModule.forRoot(config), HealthModule],
      controllers: [AppController],
    };
  }
}
