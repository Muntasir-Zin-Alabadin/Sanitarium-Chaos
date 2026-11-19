// Smoke test for the integration harness: a fresh, migrated PostgreSQL 16 database
// per file, reached through the test Prisma client (@prisma/adapter-pg).
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';

describeWithDatabase('integration database harness', () => {
  const db = useTestDatabase();

  it('connects to a fresh PostgreSQL 16 database and runs SELECT 1', async () => {
    const { prisma, database } = db();
    const rows = await prisma.$queryRaw<
      { one: number; db: string; version: number }[]
    >`SELECT 1 AS one, current_database() AS db, current_setting('server_version_num')::int AS version`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.one).toBe(1);
    expect(rows[0]?.db).toBe(database.name);
    expect(Math.floor((rows[0]?.version ?? 0) / 10_000)).toBe(16);
  });

  it('has the Prisma migrations table, so `prisma migrate deploy` ran', async () => {
    const { prisma } = db();
    const rows = await prisma.$queryRaw<{ present: boolean }[]>`
      SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present`;
    expect(rows[0]?.present).toBe(true);
  });
});
