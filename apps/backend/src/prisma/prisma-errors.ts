// Recognizes a unique-constraint violation from Prisma: P2002 from model queries, or a raw
// query failure (P2010) whose driver adapter error kind is `UniqueConstraintViolation`.
// Library error objects only; values are read with own-property checks.

const MAX_CAUSE_DEPTH = 5;

function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
  return (value as Record<string, unknown>)[key];
}

export function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current !== undefined; depth += 1) {
    if (field(current, 'code') === 'P2002') return true;
    const adapterKind = field(
      field(field(field(current, 'meta'), 'driverAdapterError'), 'cause'),
      'kind',
    );
    if (adapterKind === 'UniqueConstraintViolation') return true;
    if (field(field(current, 'cause'), 'kind') === 'UniqueConstraintViolation') return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}
