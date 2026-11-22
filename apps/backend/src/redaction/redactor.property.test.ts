import type { JsonValue } from '@sanitarium/contracts';
import fc from 'fast-check';

import { REDACTED, SECRET_TEXT_RULES, redactor } from './redactor';

// Every planted secret is generated at runtime, so the source holds no secret-shaped
// literal for the secret scan.

/** Independent copy of the design 4.2 key rule (the oracle, not the implementation). */
const ORACLE_SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|authorization|cookie|credential/i;

/** A generated value plus the substrings that must not survive redaction. */
interface Node {
  readonly json: JsonValue;
  readonly sensitive: readonly string[];
}

const chars = (alphabet: string, min: number, max: number): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...alphabet.split('')), { minLength: min, maxLength: max })
    .map((list) => list.join(''));

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const ALNUM = `${LOWER}${LOWER.toUpperCase()}0123456789`;
const DIGITS = '0123456789';
const HEX = '0123456789abcdef';

/** Filler prose: letters and spaces only, never the word that starts a bearer token. */
const wordArb = chars(LOWER, 1, 8).filter((word) => !/bearer/i.test(word));
const fillerArb = fc.array(wordArb, { maxLength: 4 }).map((words) => words.join(' '));

/** One planted secret: the full text and the part that must be gone afterwards. */
const secretArb: fc.Arbitrary<{ text: string; sensitive: string }> = fc
  .oneof(
    fc
      .tuple(chars(`${LOWER}${DIGITS}._`, 1, 10), chars(LOWER, 1, 8), chars(LOWER, 2, 4))
      .map(([local, domain, tld]) => [local, `${domain}.${tld}`].join('@')),
    fc
      .tuple(fc.constantFrom(...'123456789'.split('')), chars(DIGITS, 7, 14))
      .map(([first, rest]) => `+${first}${rest}`),
    fc
      .tuple(
        chars(DIGITS, 3, 3),
        chars(DIGITS, 3, 3),
        chars(DIGITS, 4, 4),
        fc.constantFrom('-', '.', ' '),
      )
      .map(([a, b, c, sep]) => `(${a}) ${b}${sep}${c}`),
    fc
      .tuple(fc.constantFrom('Bearer', 'bearer', 'BEARER'), chars(`${ALNUM}._~+/=-`, 1, 30))
      .map(([word, token]) => `${word} ${token}`),
    fc
      .tuple(chars(`${ALNUM}_-`, 1, 20), chars(`${ALNUM}_-`, 1, 20), chars(`${ALNUM}_-`, 1, 20))
      .map(([a, b, c]) => ['ey', 'J', a, '.', b, '.', c].join('')),
    chars(`${ALNUM}_-`, 35, 35).map((rest) => ['AI', 'za', rest].join('')),
    chars(ALNUM, 20, 40).map((rest) => ['s', 'k-', rest].join('')),
    // A long hex run always holds a digit (letter-only runs are kept by design 4.2 rules).
    fc
      .tuple(chars(HEX, 31, 63), fc.constantFrom(...DIGITS.split('')))
      .map(([run, digit]) => `${digit}${run}`),
  )
  .map((text) => ({ text, sensitive: text }));

/** A credential URL: the user info must be gone, the scheme and host may stay. */
const credentialUrlArb = fc
  .tuple(fc.constantFrom('https', 'postgresql', 'redis'), chars(LOWER, 1, 8), chars(ALNUM, 1, 12))
  .map(([scheme, user, pass]) => {
    const userInfo = [user, pass].join(':');
    return { text: `${scheme}://${userInfo}@host.example/x`, sensitive: `${userInfo}@` };
  });

/** A string mixing filler with one to three planted secrets. */
const secretTextArb: fc.Arbitrary<Node> = fc
  .array(fc.tuple(fillerArb, fc.oneof(secretArb, credentialUrlArb)), {
    minLength: 1,
    maxLength: 3,
  })
  .chain((parts) =>
    fillerArb.map((tail) => ({
      json: [...parts.map(([filler, secret]) => `${filler} ${secret.text}`), tail].join(' ').trim(),
      sensitive: parts.map(([, secret]) => secret.sensitive),
    })),
  );

const leafArb: fc.Arbitrary<Node> = fc.oneof(
  secretTextArb,
  fillerArb.map((json) => ({ json, sensitive: [] })),
  fc.integer().map((json) => ({ json, sensitive: [] })),
  fc.boolean().map((json) => ({ json, sensitive: [] })),
  fc.constant({ json: null, sensitive: [] }),
);

const secretKeyArb = fc.constantFrom(
  'password',
  'pass',
  'passwd',
  'clientSecret',
  'token',
  'x-session-token',
  'apiKey',
  'api_key',
  'API-KEY',
  'Authorization',
  'cookie',
  'Set-Cookie',
  'credential',
  'credentials',
);
const plainKeyArb = chars(LOWER, 1, 8).filter((key) => !ORACLE_SECRET_KEY.test(key));
const keyArb = fc.oneof(
  { weight: 4, arbitrary: plainKeyArb },
  { weight: 2, arbitrary: secretKeyArb },
  { weight: 1, arbitrary: fc.constant('__proto__') },
);

function objectNode(entries: ReadonlyArray<readonly [string, Node]>): Node {
  const json: { [key: string]: JsonValue } = {};
  for (const [key, child] of entries) {
    Object.defineProperty(json, key, {
      value: child.json,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { json, sensitive: entries.flatMap(([, child]) => child.sensitive) };
}

const { node: nodeArb } = fc.letrec<{ node: Node; array: Node; object: Node }>((tie) => ({
  node: fc.oneof({ depthSize: 'small' }, leafArb, tie('array'), tie('object')),
  array: fc.array(tie('node'), { maxLength: 4 }).map((children) => ({
    json: children.map((child) => child.json),
    sensitive: children.flatMap((child) => child.sensitive),
  })),
  object: fc.array(fc.tuple(keyArb, tie('node')), { maxLength: 5 }).map(objectNode),
}));

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/** Names of the Redactor text rules that would still change `text`. */
function rulesThatStillMatch(text: string): string[] {
  return SECRET_TEXT_RULES.filter((rule) => {
    const fresh = new RegExp(rule.pattern.source, rule.pattern.flags);
    return [...text.matchAll(fresh)].some(
      (match) => rule.replace(match[0], ...match.slice(1)) !== match[0],
    );
  }).map((rule) => rule.name);
}

const FILLER_ONLY = /^[a-z ]*$/;

/** Structure, keys, key rule and untouched non-secret leaves (input vs output). */
function checkShape(input: JsonValue, output: unknown): void {
  if (typeof input === 'string') {
    expect(typeof output).toBe('string');
    expect(rulesThatStillMatch(output as string)).toEqual([]);
    if (FILLER_ONLY.test(input)) expect(output).toBe(input);
    return;
  }
  if (input === null || typeof input !== 'object') {
    expect(output).toBe(input);
    return;
  }
  if (Array.isArray(input)) {
    expect(Array.isArray(output)).toBe(true);
    const list = output as unknown[];
    expect(list).toHaveLength(input.length);
    input.forEach((item, i) => checkShape(item, list[i]));
    return;
  }
  expect(typeof output === 'object' && output !== null && !Array.isArray(output)).toBe(true);
  const record = output as Record<string, unknown>;
  expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
  expect(Object.keys(record)).toEqual(Object.keys(input));
  for (const key of Object.keys(input)) {
    if (ORACLE_SECRET_KEY.test(key)) expect(record[key]).toBe(REDACTED);
    else checkShape(input[key] as JsonValue, record[key]);
  }
}

describe('Property 26', () => {
  // Feature: sanitarium-chaos, Property 26: The Redactor removes secret patterns and leaves the original untouched
  // **Validates: Requirements 10.9, 15.1, 16.1, 16.7**
  it('removes planted secrets, keeps structure and non-secret keys, is idempotent and never mutates', () => {
    fc.assert(
      fc.property(nodeArb, ({ json, sensitive }) => {
        const input = deepFreeze(json);
        const before = JSON.stringify(input);

        const once = redactor.sanitize(input);

        // The original is untouched (it is also deep-frozen, so a write would throw).
        expect(JSON.stringify(input)).toBe(before);
        // No planted secret survives anywhere in the copy.
        const serialized = JSON.stringify(once);
        for (const secret of sensitive) expect(serialized.includes(secret)).toBe(false);
        // Same structure and keys; secret-keyed values replaced; no secret pattern left.
        checkShape(input, once);
        // Idempotent.
        expect(redactor.sanitize(once)).toEqual(once);
        // A string goes through the same rules on both entry points.
        if (typeof input === 'string') expect(redactor.sanitizeText(input)).toBe(once);
      }),
    );
  });
});
