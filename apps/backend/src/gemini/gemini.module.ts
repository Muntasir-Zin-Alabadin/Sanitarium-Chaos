import { Module } from '@nestjs/common';
import type { Logger } from 'pino';

import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { ROOT_LOGGER } from '../logging/logging.module';
import { GEMINI_GATEWAY } from './gemini-gateway.port';
import { createGeminiGateway } from './genai-gateway';

/**
 * Provides the GeminiGateway port (task 4.6). Without GEMINI_API_KEY the provider is the
 * NOT_CONFIGURED gateway and the app still starts. Tests override GEMINI_GATEWAY with the
 * fake from test/helpers/fake-gemini-gateway.ts.
 */
@Module({
  providers: [
    {
      provide: GEMINI_GATEWAY,
      useFactory: (config: AppConfig, logger: Logger) => createGeminiGateway(config, logger),
      inject: [APP_CONFIG, ROOT_LOGGER],
    },
  ],
  exports: [GEMINI_GATEWAY],
})
export class GeminiModule {}
