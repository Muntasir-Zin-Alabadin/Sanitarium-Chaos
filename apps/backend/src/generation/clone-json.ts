// Deep copy of a JSON value that shares no reference with its input. Own keys only;
// `Object.fromEntries` defines a `__proto__` key as an ordinary own property, so the copy
// keeps such keys (needed for exact replay) without touching any prototype.
import type { JsonObject, JsonValue } from '@sanitarium/contracts';

import type { ReadonlyJsonValue } from '../execution/executor.port';

export function cloneJson(value: ReadonlyJsonValue): JsonValue {
  if (Array.isArray(value)) return (value as readonly ReadonlyJsonValue[]).map(cloneJson);
  if (value !== null && typeof value === 'object') {
    const record = value as { readonly [key: string]: ReadonlyJsonValue };
    return Object.fromEntries(Object.keys(record).map((key) => [key, cloneJson(record[key]!)]));
  }
  return value as JsonValue;
}

export function cloneJsonObject(value: { readonly [key: string]: ReadonlyJsonValue }): JsonObject {
  return cloneJson(value) as JsonObject;
}
