// Integration database helpers (design 8.2, Req 32.2).
//
// Integration tests run against PostgreSQL 16 only: `docker compose up -d db` locally,
// the `postgres:16` service in CI. Never Neon, never pg-mem or SQLite.
// Each test file gets its own fresh database, migrated with `prisma migrate deploy`
// (DATABASE_URL_UNPOOLED override), and dropped afterwards. Files can run in parallel.
//
// Runtime code uses createPrismaClient (Neon WebSocket adapter), which cannot talk to
// plain PostgreSQL; tests use createTestPrismaClient (@prisma/adapter-pg) instead.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client';

const execFileAsync = promisify(execFile);

export const TEST_DATABASE_URL_ENV = 'TEST_DATABASE_URL';

export const SKIP_MESSAGE =
  `Integration tests skipped: ${TEST_DATABASE_URL_ENV} is not set. ` +
  'Start PostgreSQL 16 with `docker compose up -d db` and set ' +
  `${TEST_DATABASE_URL_ENV}=postgresql://postgres:postgres@localhost:5432/sanitarium_test`;

const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const DATABASE_NAME = /^sc_test_[a-z0-9_]{1,40}$/;
/** Creating a database and running `prisma migrate deploy` (CLI start-up included). */
const SETUP_TIMEOUT_MS = 120_000;

/** The admin URL of the throwaway test server, or undefined when integration tests are off. */
export function testDatabaseUrl(): string | undefined {
  const value = process.env[TEST_DATABASE_URL_ENV]?.trim();
  return value ? value : undefined;
}

/**
 * `describe` when TEST_DATABASE_URL is set, otherwise `describe.skip` plus one warning
 * that says how to enable the suite.
 */
export function describeWithDatabase(name: string, fn: () => void): void {
  if (testDatabaseUrl()) {
    describe(name, fn);
    return;
  }
  console.warn(SKIP_MESSAGE);
  describe.skip(name, fn);
}

/**
 * Validates the admin URL. Tests create and drop databases, so only a loopback
 * PostgreSQL server (Docker or the CI service) is accepted.
 */
export function parseAdminUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${TEST_DATABASE_URL_ENV} is not a valid URL`);
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error(`${TEST_DATABASE_URL_ENV} must use the postgresql:// scheme`);
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      `${TEST_DATABASE_URL_ENV} must point at a local PostgreSQL 16 (localhost); refusing host "${url.hostname}"`,
    );
  }
  return url;
}

/** Builds the URL of `databaseName` on the same server as `adminUrl`. */
export function databaseUrl(adminUrl: URL, databaseName: string): string {
  const url = new URL(adminUrl.toString());
  url.pathname = `/${databaseName}`;
  return url.toString();
}

/** A unique, identifier-safe database name for one test file. */
export function newDatabaseName(): string {
  return `sc_test_${process.pid}_${randomBytes(6).toString('hex')}`;
}

async function withAdminClient<T>(adminUrl: URL, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

function assertSafeName(databaseName: string): void {
  if (!DATABASE_NAME.test(databaseName)) {
    throw new Error(`Unsafe test database name "${databaseName}"`);
  }
}

/**
 * Same retry policy as the production `scripts/migrate-retry.mjs` (design 3.2.2, D-7):
 * up to 5 attempts, 3 s apart, and only when the output looks like a connection error.
 * Many Jest workers starting at once against one Docker PostgreSQL can make the CLI see
 * P1001 for a moment; a failing migration is never retried.
 */
export const MIGRATE_RETRY = { attempts: 5, backoffMs: 3000 } as const;
const MIGRATE_CONNECTION_ERROR = /P1001|P1002|ETIMEDOUT|ECONNRESET|Can't reach database server/i;

/** True when `prisma migrate deploy` output shows a connection-class failure. */
export function isMigrateConnectionError(output: string): boolean {
  return MIGRATE_CONNECTION_ERROR.test(output);
}

/** Runs `prisma migrate deploy` against `url` (passed as DATABASE_URL_UNPOOLED, never logged). */
export async function migrateDeploy(url: string): Promise<void> {
  const prismaCli = require.resolve('prisma/build/index.js', { paths: [BACKEND_ROOT] });
  for (let attempt = 1; ; attempt += 1) {
    try {
      await execFileAsync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
        cwd: BACKEND_ROOT,
        env: { ...process.env, DATABASE_URL_UNPOOLED: url },
        timeout: 60_000,
      });
      return;
    } catch (error) {
      const output = error as { stdout?: string; stderr?: string };
      const text = `${output.stdout ?? ''}\n${output.stderr ?? ''}`;
      if (attempt < MIGRATE_RETRY.attempts && isMigrateConnectionError(text)) {
        await new Promise((resolve) => setTimeout(resolve, MIGRATE_RETRY.backoffMs));
        continue;
      }
      throw new Error(
        `prisma migrate deploy failed after ${attempt} attempt(s):\n${text}`.replaceAll(
          url,
          '<test database url>',
        ),
      );
    }
  }
}

export interface TestDatabase {
  readonly name: string;
  /** Connection URL of the fresh database. */
  readonly url: string;
  /** Drops the database (terminating open connections). */
  drop(): Promise<void>;
}

/** Creates a fresh database on the test server and applies all migrations. */
export async function createTestDatabase(rawAdminUrl: string): Promise<TestDatabase> {
  const adminUrl = parseAdminUrl(rawAdminUrl);
  const name = newDatabaseName();
  assertSafeName(name);
  // The name is generated and validated above; identifiers cannot be bound as parameters.
  await withAdminClient(adminUrl, (client) => client.query(`CREATE DATABASE "${name}"`));
  const url = databaseUrl(adminUrl, name);
  const drop = async (): Promise<void> => {
    await withAdminClient(adminUrl, (client) =>
      client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
    );
  };
  try {
    await migrateDeploy(url);
  } catch (error) {
    await drop();
    throw error;
  }
  return { name, url, drop };
}

/** Prisma client for local or CI PostgreSQL (tests only; runtime uses createPrismaClient). */
export function createTestPrismaClient(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/**
 * Moves the next opportunistic cleanup (task 3.10) one day into the future. The first
 * Session created in a fresh database would otherwise start a background cleanup that
 * deletes the expired Session rows other suites insert on purpose. Cleanup tests make it
 * due again with `UPDATE maintenance_state SET next_run_at = now()`.
 */
export async function parkCleanup(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRaw`
    UPDATE maintenance_state SET next_run_at = now() + interval '1 day' WHERE key = 'cleanup'`;
}

export interface TestDatabaseHandle {
  readonly database: TestDatabase;
  readonly prisma: PrismaClient;
}

/**
 * Registers beforeAll/afterAll hooks that create a fresh migrated database for the
 * current test file and drop it afterwards. Read the handle inside tests or hooks.
 * Call inside `describeWithDatabase`.
 */
export function useTestDatabase(): () => TestDatabaseHandle {
  let handle: TestDatabaseHandle | undefined;

  beforeAll(async () => {
    const adminUrl = testDatabaseUrl();
    if (!adminUrl) throw new Error(SKIP_MESSAGE);
    const database = await createTestDatabase(adminUrl);
    const prisma = createTestPrismaClient(database.url);
    await parkCleanup(prisma);
    handle = { database, prisma };
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    if (!handle) return;
    await handle.prisma.$disconnect();
    await handle.database.drop();
    handle = undefined;
  }, SETUP_TIMEOUT_MS);

  return () => {
    if (!handle) throw new Error('Test database is not ready (use it inside tests or hooks)');
    return handle;
  };
}
