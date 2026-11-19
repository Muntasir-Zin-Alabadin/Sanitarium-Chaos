import { z } from 'zod';

// JSON value schemas shared by every contract that carries a payload or body.
// Zod copies records into fresh objects; a `__proto__` key in parsed input is
// dropped and never becomes a prototype (checked in json.test.ts).

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** Any JSON value. Numbers must be finite (Zod 4 rejects NaN and Infinity). */
export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
  ]),
);

/** A JSON object (not an array, not a primitive). */
export const JsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), JsonValueSchema);

/**
 * UTF-8 byte length of a string, computed without TextEncoder or Buffer so the
 * function has no DOM or Node dependency. A lone surrogate counts as 3 bytes,
 * the size of the U+FFFD replacement that an encoder would emit.
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint < 0x80) bytes += 1;
    else if (codePoint < 0x800) bytes += 2;
    else if (codePoint < 0x10000) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

/** UTF-8 byte length of the JSON serialization of a value. */
export function jsonByteLength(value: JsonValue): number {
  return utf8ByteLength(JSON.stringify(value));
}
