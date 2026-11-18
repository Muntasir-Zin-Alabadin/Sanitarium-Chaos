// Fixture: 2 violations in this file.
declare const db: { $queryRaw(strings: TemplateStringsArray, ...values: unknown[]): unknown };
declare const id: number;

export const a = db.$queryRaw`SELECT pg_advisory_lock(${id})`;
export const b = 'select PG_TRY_ADVISORY_LOCK (1)';
