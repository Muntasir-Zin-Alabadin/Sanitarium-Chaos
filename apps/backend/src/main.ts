import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { FACILITY_NAME } from '@sanitarium/contracts';
import { AppModule } from './app.module';
import { ConfigValidationError, loadConfig } from './config/app-config';
import { configureApp, NEST_APP_OPTIONS } from './http/configure-app';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  // Validate the environment before Nest starts (Req 23.2, 23.4, 38.9, 38.12). On any
  // violation, log variable names and rules (never values) and refuse to start.
  let loaded: ReturnType<typeof loadConfig>;
  try {
    loaded = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      logger.error(error.message);
      process.exit(1);
    }
    throw error;
  }
  const { config, warnings } = loaded;
  for (const warning of warnings) logger.warn(`${warning.variable}: ${warning.rule}`);

  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot(config),
    NEST_APP_OPTIONS,
  );
  configureApp(app, config);
  // Render sends SIGTERM before stopping an instance; let Nest close cleanly.
  app.enableShutdownHooks();
  await app.listen(config.PORT, '0.0.0.0');
  logger.log(
    `${FACILITY_NAME} backend listening on port ${config.PORT} ` +
      `(NODE_ENV=${config.NODE_ENV}, Gemini ${config.GEMINI_API_KEY ? 'configured' : 'not configured, fallback only'})`,
  );
}

void bootstrap();
