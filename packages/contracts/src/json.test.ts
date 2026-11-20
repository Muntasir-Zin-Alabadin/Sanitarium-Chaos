import { JsonObjectSchema, JsonValueSchema, isStorableText, utf8ByteLength } from './json';

describe('isStorableText', () => {
  it.each([
    ['', true],
    ['plain', true],
    ['😀 pair', true],
    ['a\u0000b', false],
    ['\ud800', false],
    ['x\udc00', false],
    ['\udc00\ud800', false],
  ])('%j is storable: %p', (text, storable) => {
    expect(isStorableText(text)).toBe(storable);
  });

  it('rejects unstorable JSON strings and keys (Property 8)', () => {
    expect(JsonValueSchema.safeParse(['ok', '\u0000']).success).toBe(false);
    expect(JsonObjectSchema.safeParse({ '\ud800': 1 }).success).toBe(false);
    expect(JsonObjectSchema.safeParse({ ok: '😀' }).success).toBe(true);
  });
});

describe('utf8ByteLength', () => {
  it.each([
    ['', 0],
    ['abc', 3],
    ['é', 2],
    ['€', 3],
    ['😀', 4],
    ['\ud800', 3],
  ])('counts %p as %d bytes', (text, bytes) => {
    expect(utf8ByteLength(text)).toBe(bytes);
  });
});

describe('JsonValueSchema', () => {
  it('accepts nested JSON', () => {
    expect(JsonValueSchema.safeParse({ a: [1, 'b', null, { c: true }] }).success).toBe(true);
  });

  it('rejects non-finite numbers and undefined', () => {
    expect(JsonValueSchema.safeParse(Number.NaN).success).toBe(false);
    expect(JsonValueSchema.safeParse(Number.POSITIVE_INFINITY).success).toBe(false);
    expect(JsonValueSchema.safeParse(undefined).success).toBe(false);
  });

  it('rejects arrays as JSON objects', () => {
    expect(JsonObjectSchema.safeParse([1, 2]).success).toBe(false);
  });

  it('never turns a parsed __proto__ key into a prototype', () => {
    const input: unknown = JSON.parse('{"__proto__":{"polluted":true},"a":1}');
    const parsed = JsonObjectSchema.parse(input);
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.hasOwn(parsed, 'polluted')).toBe(false);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(parsed['a']).toBe(1);
  });
});
