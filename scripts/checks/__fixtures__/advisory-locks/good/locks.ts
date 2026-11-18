// Fixture: transaction-level locks only, 0 violations.
declare const db: { $queryRaw(strings: TemplateStringsArray, ...values: unknown[]): unknown };
declare const id: number;

export const a = db.$queryRaw`SELECT pg_advisory_xact_lock(${id})`;
export const b = 'select pg_try_advisory_xact_lock(1)';
export const pg_advisory_lock_name = 'identifier without a call';
