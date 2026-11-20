// Canonical JSON text: object keys sorted, own enumerable keys only. Equal JSON values give
// equal text regardless of key order. Used for payload dedupe and echo comparison.

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value)) ?? 'null';
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    // Entries keep `__proto__` as an ordinary own key (Object.fromEntries defines it).
    return Object.fromEntries(
      keys.map((key) => [key, canonicalize((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}
