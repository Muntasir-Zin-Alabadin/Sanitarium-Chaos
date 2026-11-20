// Nest-managed Prisma client (design 3.3). Runtime uses the pooled DATABASE_URL through
// @prisma/adapter-neon (createRuntimeAdapter; DATABASE_DRIVER=pg, non-production only,
// switches to @prisma/adapter-pg for the local Playwright journey); the CLI uses DATABASE_URL_UNPOOLED via
// prisma.config.ts. The client connects lazily on the first query, so app start and
// GET /health/live never touch the database.
//
// Tests replace this provider with a @prisma/adapter-pg client against Docker
// PostgreSQL: `overrides: [{ token: PrismaService, useValue: createTestPrismaClient(url) }]`.
import {
  type DynamicModule,
  Global,
  Injectable,
  Module,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { SqlDriverAdapterFactory } from '@prisma/client/runtime/client';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { PrismaClient } from '../generated/prisma/client';
import { createRuntimeAdapter } from './create-prisma-client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(adapter: SqlDriverAdapterFactory) {
    super({ adapter });
  }

  /** Closes the pool on app.close() and on SIGTERM (enableShutdownHooks in main.ts). */
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

@Global()
@Module({})
export class PrismaModule {
  static forRoot(): DynamicModule {
    return {
      module: PrismaModule,
      providers: [
        {
          provide: PrismaService,
          inject: [APP_CONFIG],
          useFactory: async (config: AppConfig) =>
            new PrismaService(
              await createRuntimeAdapter(config.DATABASE_DRIVER, config.DATABASE_URL),
            ),
        },
      ],
      exports: [PrismaService],
    };
  }
}
