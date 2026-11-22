// Redactor (design 4.2; Req 16.1, 16.7, 16.8, 15.7; security steering "Untrusted data").
//
// Produces a Sanitized_Copy of a JSON value or a string. It is pure, idempotent
// (`sanitize(sanitize(x))` equals `sanitize(x)`) and never mutates its input. The
// branded `Sanitized<T>` type can only be produced here: the brand symbol is not
// exported, so other modules cannot cast to it without going through this module.
//
// Rules:
// - JSON keys matching REDACT_KEY_PATTERN have their whole value replaced with REDACTED.
// - String values (and plain text) are scanned for the SECRET_TEXT_RULES below, applied
//   in order and repeated until nothing changes, so the result is a fixpoint.
// - Original_Payloads are never passed through here for storage (Req 16.7); only copies
//   for prompts, logs, exports and stored stack traces are.
import type { JsonValue } from '@sanitarium/contracts';

export const REDACTED = '[REDACTED]';

declare const sanitizedBrand: unique symbol;

/** A value produced by the Redactor. Only this module creates it. */
export type Sanitized<T> = T & { readonly [sanitizedBrand]: true };

export interface Redactor {
  sanitize<T extends JsonValue>(value: T): Sanitized<T>;
  sanitizeText(text: string): Sanitized<string>;
}

/** Keys whose values are replaced whole (design 4.2). */
export const REDACT_KEY_PATTERN =
  /pass(word)?|secret|token|api[-_]?key|authorization|cookie|credential/i;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface TextRule {
  readonly name: string;
  /** Global regex. Also used by tests to assert that no match is left. */
  readonly pattern: RegExp;
  readonly replace: (match: string, ...groups: string[]) => string;
}

const toMarker = (): string => REDACTED;

/**
 * Secret patterns of design 4.2, in application order. User info in URLs runs first so
 * the email rule does not split `user:pass@host`. Quotes and backslashes are excluded
 * from user info and bearer tokens so a pass over a serialized JSON line keeps it valid.
 */
export const SECRET_TEXT_RULES: readonly TextRule[] = [
  {
    name: 'url-credentials',
    pattern: /\b([a-z][a-z0-9+.-]*:\/\/)[^\s:/@"\\]+:[^\s/@"\\]+@/gi,
    replace: (_match, scheme = '') => `${scheme}${REDACTED}@`,
  },
  { name: 'bearer', pattern: /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, replace: toMarker },
  {
    name: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
    replace: toMarker,
  },
  { name: 'google-api-key', pattern: /AIza[0-9A-Za-z_-]{35}/g, replace: toMarker },
  { name: 'sk-key', pattern: /sk-[A-Za-z0-9]{20,}/g, replace: toMarker },
  {
    name: 'email',
    pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
    replace: toMarker,
  },
  {
    // Long hex or base64 runs. A UUID and a run without any digit (for example a
    // file path or a long identifier) are kept; random key material contains digits.
    // Runs before the phone rules so a phone match cannot take the tail digits of a run.
    name: 'long-run',
    pattern: /(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_-]{32,}={0,2}/g,
    replace: (match) => (UUID.test(match) || !/\d/.test(match) ? match : REDACTED),
  },
  { name: 'phone-e164', pattern: /\+[1-9]\d{7,14}(?!\d)/g, replace: toMarker },
  {
    name: 'phone-separated',
    pattern: /(?<!\d)(?:\+?\d{1,3}[-. ])?\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}(?!\d)/g,
    replace: toMarker,
  },
];

const MAX_TEXT_PASSES = 4;
/** Values nested deeper than this are replaced whole (bounded recursion). */
const MAX_DEPTH = 64;

function redactText(text: string): string {
  let current = text;
  for (let pass = 0; pass < MAX_TEXT_PASSES; pass += 1) {
    let next = current;
    for (const rule of SECRET_TEXT_RULES) {
      next = next.replace(rule.pattern, rule.replace);
    }
    if (next === current) return next;
    current = next;
  }
  return current;
}

function redactValue(value: JsonValue, depth: number): JsonValue {
  if (depth > MAX_DEPTH) return REDACTED;
  if (typeof value === 'string') return redactText(value);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  const out: { [key: string]: JsonValue } = {};
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(value, key)) continue;
    const child = value[key] as JsonValue;
    // defineProperty keeps a `__proto__` key an own property (no prototype change).
    Object.defineProperty(out, key, {
      value: REDACT_KEY_PATTERN.test(key) ? REDACTED : redactValue(child, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/**
 * The Redactor. `sanitize` keeps the JSON structure; a redacted value becomes the string
 * REDACTED, so `Sanitized<T>` describes the shape, not the exact leaf types.
 */
export const redactor: Redactor = {
  sanitize<T extends JsonValue>(value: T): Sanitized<T> {
    return redactValue(value, 0) as Sanitized<T>;
  },
  sanitizeText(text: string): Sanitized<string> {
    return redactText(text) as Sanitized<string>;
  },
};
