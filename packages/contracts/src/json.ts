import { z } from 'zod';

// JSON value schemas shared by every contract that carries a payload or body.
// Zod copies records into fresh objects; a `__proto__` key in parsed input is
// dropped and never becomes a prototype (checked in json.test.ts).

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * True when PostgreSQL stores `text` unchanged (Property 8): no U+0000 (rejected by text,
 * varchar and jsonb) and no lone surrogate (rejected by jsonb, replaced by U+FFFD when a
 * text column is encoded as UTF-8).
 */
export function isStorableText(text: string): boolean {
  return !text.includes('\u0000') && !LONE_SURROGATE.test(text);
}

const STORABLE_TEXT_MESSAGE = 'text contains U+0000 or a lone surrogate';

/** A string that PostgreSQL stores unchanged, with optional length bounds (UTF-16 units). */
export function storedText(maxLength?: number, minLength = 0): z.ZodType<string> {
  let schema = z.string().min(minLength);
  if (maxLength !== undefined) schema = schema.max(maxLength);
  return schema.refine(isStorableText, { message: STORABLE_TEXT_MESSAGE });
}

const JsonString = storedText();

/**
 * Any JSON value. Numbers must be finite (Zod 4 rejects NaN and Infinity). Strings and keys
 * must be storable text (`isStorableText`).
 */
export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    JsonString,
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(storedText(), JsonValueSchema),
  ]),
);

/** A JSON object (not an array, not a primitive). */
export const JsonObjectSchema: z.ZodType<JsonObject> = z.record(storedText(), JsonValueSchema);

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
