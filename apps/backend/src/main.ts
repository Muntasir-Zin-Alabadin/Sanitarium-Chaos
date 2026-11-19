import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { FACILITY_NAME } from '@sanitarium/contracts';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Render sends SIGTERM before stopping an instance; let Nest close cleanly.
  app.enableShutdownHooks();
  // Env validation (Zod) replaces this fallback in a later task. Render sets PORT.
  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port, '0.0.0.0');
  new Logger('Bootstrap').log(`${FACILITY_NAME} backend listening on port ${port}`);
}

void bootstrap();
