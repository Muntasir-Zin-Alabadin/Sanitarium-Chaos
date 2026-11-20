import fc from 'fast-check';
import {
  decodeBase64Url,
  encodeBase64Url,
  generateSessionToken,
  isValidSessionToken,
  type RandomSource,
} from './index';

// The oracle restates the Session_Token rule (design 3.4, security steering): a string of
// exactly 43 UTF-16 code units, each one of A-Z, a-z, 0-9, '-' or '_'. It does not use
// SESSION_TOKEN_PATTERN. Tokens are built at runtime only (no 43-character literals; gitleaks).

const TOKEN_LENGTH = 43;
const TOKEN_BYTES = 32;

function isTokenCharCode(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x30 && code <= 0x39) || // 0-9
    code === 0x2d || // -
    code === 0x5f // _
  );
}

function oracleIsCanonical(value: unknown): boolean {
  if (typeof value !== 'string' || value.length !== TOKEN_LENGTH) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (!isTokenCharCode(value.charCodeAt(i))) return false;
  }
  return true;
}

const ALPHABET = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  ...'abcdefghijklmnopqrstuvwxyz',
  ...'0123456789',
  '-',
  '_',
];

/** One character outside the alphabet: base64 padding and standard-alphabet characters, whitespace, look-alikes. */
const OUTSIDE_CHARS = [
  '=',
  '+',
  '/',
  ' ',
  '\t',
  '\n',
  '\r',
  '\0',
  '.',
  '~',
  '%',
  '\u00a0', // no-break space
  '\u200b', // zero-width space
  '\u2010', // hyphen
  '\u2212', // minus sign
  '\uff3f', // fullwidth low line
  '\uff10', // fullwidth digit zero
  '\u0410', // Cyrillic A
  '\u043e', // Cyrillic o
  '\u0391', // Greek Alpha
];

const bytes32 = fc.uint8Array({ minLength: TOKEN_BYTES, maxLength: TOKEN_BYTES });

/** Fixed bytes as a RandomSource, so generateSessionToken runs on generated input. */
const sourceOf = (bytes: Uint8Array): RandomSource => ({
  getRandomValues: <T extends Uint8Array>(array: T): T => {
    array.set(bytes.subarray(0, array.length));
    return array;
  },
});

type Case = { kind: 'canonical'; bytes: Uint8Array } | { kind: 'other'; value: unknown };

const canonical: fc.Arbitrary<Case> = bytes32.map((bytes) => ({ kind: 'canonical', bytes }));

const tokenString = bytes32.map((bytes) => encodeBase64Url(bytes));

const nearMiss: fc.Arbitrary<unknown> = fc.oneof(
  // 42 characters: one character removed.
  fc
    .tuple(tokenString, fc.nat({ max: TOKEN_LENGTH - 1 }))
    .map(([t, i]) => t.slice(0, i) + t.slice(i + 1)),
  // 44 characters: one alphabet character inserted.
  fc
    .tuple(tokenString, fc.nat({ max: TOKEN_LENGTH }), fc.constantFrom(...ALPHABET))
    .map(([t, i, c]) => t.slice(0, i) + c + t.slice(i)),
  // 43 characters with one replaced by a character outside the alphabet.
  fc
    .tuple(tokenString, fc.nat({ max: TOKEN_LENGTH - 1 }), fc.constantFrom(...OUTSIDE_CHARS))
    .map(([t, i, c]) => t.slice(0, i) + c + t.slice(i + 1)),
  // A token with an outside character added at the start or end (padding, trailing newline).
  fc
    .tuple(tokenString, fc.constantFrom(...OUTSIDE_CHARS), fc.boolean())
    .map(([t, c, atEnd]) => (atEnd ? t + c : c + t)),
  // A boxed String is not a string.
  tokenString.map((t) => new String(t)),
);

const randomString: fc.Arbitrary<unknown> = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 60 }),
  // Exactly 43 code units drawn mostly from the alphabet, sometimes from outside it.
  fc.string({
    unit: fc.oneof(
      { weight: 20, arbitrary: fc.constantFrom(...ALPHABET) },
      { weight: 1, arbitrary: fc.constantFrom(...OUTSIDE_CHARS) },
    ),
    minLength: TOKEN_LENGTH,
    maxLength: TOKEN_LENGTH,
  }),
);

const nonString: fc.Arbitrary<unknown> = fc
  .anything({ withBoxedValues: true, withTypedArray: true })
  .filter((value) => typeof value !== 'string');

const other: fc.Arbitrary<Case> = fc
  .oneof(nearMiss, randomString, nonString)
  .map((value) => ({ kind: 'other', value }));

// Feature: sanitarium-chaos, Property 17: Token validation accepts exactly canonical tokens
// **Validates: Requirements 2.1, 2.6**
describe('Property 17: Token validation accepts exactly canonical tokens', () => {
  it('accepts every encoded 32-byte value, decodes it back, and accepts nothing else', () => {
    fc.assert(
      fc.property(fc.oneof(canonical, other), (testCase) => {
        if (testCase.kind === 'canonical') {
          const token = generateSessionToken(sourceOf(testCase.bytes));
          expect(oracleIsCanonical(token)).toBe(true);
          expect(isValidSessionToken(token)).toBe(true);
          expect(decodeBase64Url(token)).toEqual(testCase.bytes);
          return;
        }
        expect(isValidSessionToken(testCase.value)).toBe(oracleIsCanonical(testCase.value));
      }),
    );
  });
});
