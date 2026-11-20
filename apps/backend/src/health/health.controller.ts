import { Controller, Get, Header, Inject } from '@nestjs/common';
import { DEFAULT_LIMITS, type HealthLiveView, type HealthReadyView } from '@sanitarium/contracts';
import type { Logger } from 'pino';
import { ApiException, GENERIC_MESSAGES } from '../http/api-exception';
import { ROOT_LOGGER } from '../logging/logging.module';
import { isConnectionError, READINESS_DB_RETRY, withDbRetry } from '../prisma/db-retry';
import { PrismaService } from '../prisma/prisma.service';
import { PublicRoute } from '../session/session-access';

/** Reported when the migrations table cannot be read (readiness still succeeds). */
export const MIGRATION_HEAD_UNKNOWN = 'unknown';
/** Reported when no migration has finished. */
export const MIGRATION_HEAD_NONE = 'none';

// Health endpoints (design 3.2.7, 3.10; Req 21.8, 21.9, 21.11, 24.5). No Session is
// required. Both are exempt from the overall request window and are not Session
// creation (Req 21.14, 38.8); SessionGuard skips them (`@PublicRoute()`), and the request
// window middleware skips `/health/*` (`isHealthPath` in src/http/request-window.ts).
@PublicRoute()
@Controller('health')
export class HealthController {
  private readonly log: Logger;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ROOT_LOGGER) rootLogger: Logger,
  ) {
    this.log = rootLogger.child({ component: 'health' });
  }

  /**
   * Liveness for the Render health check. It must never touch the database, so
   * platform checks do not wake Neon and a database outage does not restart the service.
   */
  @Get('live')
  @Header('Cache-Control', 'no-store')
  live(): HealthLiveView {
    return { status: 'ok' };
  }

  /**
   * Readiness for the Frontend Awakening gate: `SELECT 1` with bounded retry of
   * connection-class errors (3 attempts, 5 s each). Any failure returns 503 NOT_READY
   * with `Retry-After: 3`. `migrationHead` is diagnostic only.
   */
  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready(): Promise<HealthReadyView> {
    try {
      await withDbRetry(() => this.prisma.$queryRaw`SELECT 1`, {
        ...READINESS_DB_RETRY,
        onRetry: ({ attempt, delayMs }) =>
          this.log.warn({ attempt, delayMs }, 'health.ready.retry'),
      });
    } catch (error) {
      // Only the classification is logged; driver messages can name hosts.
      this.log.warn({ connectionClass: isConnectionError(error) }, 'health.ready.not_ready');
      throw ApiException.of('NOT_READY', GENERIC_MESSAGES.NOT_READY, {
        retryAfterSeconds: DEFAULT_LIMITS.retryAfterReadinessSeconds,
      });
    }
    return { status: 'ready', migrationHead: await this.readMigrationHead() };
  }

  /**
   * Newest applied migration from `_prisma_migrations` (design 3.10). Read from the
   * database, not the file system, so it reports what Neon actually has, wherever the
   * process runs from.
   */
  private async readMigrationHead(): Promise<string> {
    try {
      const rows = await withDbRetry(
        () => this.prisma.$queryRaw<{ migration_name: string }[]>`
          SELECT migration_name FROM _prisma_migrations
          WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
          ORDER BY migration_name DESC
          LIMIT 1`,
        { attempts: 1, attemptTimeoutMs: READINESS_DB_RETRY.attemptTimeoutMs },
      );
      return rows[0]?.migration_name ?? MIGRATION_HEAD_NONE;
    } catch {
      this.log.warn('health.ready.migration_head_unavailable');
      return MIGRATION_HEAD_UNKNOWN;
    }
  }
}
