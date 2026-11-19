// Runtime Prisma client on the Neon pooled URL (design 3.3, gate V-6).
// The CLI uses DATABASE_URL_UNPOOLED via prisma.config.ts; the runtime never does.
import { neonConfig } from '@neondatabase/serverless';
import { PrismaNeon } from '@prisma/adapter-neon';
import { PrismaClient } from '../generated/prisma/client';

/** Pool settings from design 3.3: small pool for Render Free (512 MB, 0.1 CPU). */
export const NEON_POOL_MAX = 5;
export const NEON_CONNECTION_TIMEOUT_MS = 15_000;

/** Interactive transaction limits (tech steering: maxWait 10 s, timeout 15 s). */
export const TX_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const;

/**
 * The `@prisma/adapter-neon` adapter factory for the pooled URL (WebSocket transport,
 * port 443). Node 22+ has a global WebSocket, so the `ws` package is not needed.
 * Creating it opens no connection; the pool connects on the first query.
 */
export function createNeonAdapter(connectionString: string): PrismaNeon {
  neonConfig.webSocketConstructor = WebSocket;
  return new PrismaNeon({
    connectionString,
    max: NEON_POOL_MAX,
    connectionTimeoutMillis: NEON_CONNECTION_TIMEOUT_MS,
  });
}

/** A standalone PrismaClient on Neon (scripts such as verify-neon). Nest uses PrismaService. */
export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: createNeonAdapter(connectionString) });
}
