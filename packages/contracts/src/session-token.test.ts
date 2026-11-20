import {
  decodeBase64Url,
  encodeBase64Url,
  generateSessionToken,
  isValidSessionToken,
  type RandomSource,
  SESSION_TOKEN_BYTES,
  SESSION_TOKEN_LENGTH,
} from './index';

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));

/** Deterministic RandomSource that fills with a fixed byte value. */
const fillWith = (value: number): RandomSource => ({
  getRandomValues: <T extends Uint8Array>(array: T): T => {
    array.fill(value);
    return array;
  },
});

describe('encodeBase64Url / decodeBase64Url', () => {
  // RFC 4648 section 10 vectors, without padding.
  it.each([
    ['', ''],
    ['f', 'Zg'],
    ['fo', 'Zm8'],
    ['foo', 'Zm9v'],
    ['foob', 'Zm9vYg'],
    ['fooba', 'Zm9vYmE'],
    ['foobar', 'Zm9vYmFy'],
  ])('encodes %p as %p and decodes it back', (plain, encoded) => {
    expect(encodeBase64Url(ascii(plain))).toBe(encoded);
    expect(decodeBase64Url(encoded)).toEqual(ascii(plain));
  });

  it('uses the URL-safe alphabet (- and _ instead of + and /)', () => {
    expect(encodeBase64Url(Uint8Array.of(0xfb, 0xff))).toBe('-_8');
  });

  it('rejects characters outside the alphabet and impossible lengths', () => {
    expect(decodeBase64Url('Zm9v+g')).toBeNull();
    expect(decodeBase64Url('Zm9v=')).toBeNull();
    expect(decodeBase64Url('Zm9vY')).toBeNull();
  });
});

describe('generateSessionToken', () => {
  it('encodes 32 bytes from the random source as 43 characters', () => {
    expect(generateSessionToken(fillWith(0))).toBe('A'.repeat(SESSION_TOKEN_LENGTH));
    expect(generateSessionToken(fillWith(0xff))).toBe(`${'_'.repeat(42)}8`);
  });

  it('asks the random source for exactly 32 bytes', () => {
    const lengths: number[] = [];
    generateSessionToken({
      getRandomValues: <T extends Uint8Array>(array: T): T => {
        lengths.push(array.length);
        return array;
      },
    });
    expect(lengths).toEqual([SESSION_TOKEN_BYTES]);
  });

  it('uses Web Crypto by default and yields distinct valid tokens', () => {
    const a = generateSessionToken();
    const b = generateSessionToken();
    expect(isValidSessionToken(a)).toBe(true);
    expect(isValidSessionToken(b)).toBe(true);
    expect(a).not.toBe(b);
    expect(decodeBase64Url(a)).toHaveLength(SESSION_TOKEN_BYTES);
  });
});

describe('isValidSessionToken', () => {
  it('accepts 43 base64url characters', () => {
    expect(isValidSessionToken(`${'aZ09-_'.repeat(7)}x`)).toBe(true);
  });

  it.each([
    ['too short', 'A'.repeat(42)],
    ['too long', 'A'.repeat(44)],
    ['padding', `${'A'.repeat(42)}=`],
    ['standard base64 +', `${'A'.repeat(42)}+`],
    ['standard base64 /', `${'A'.repeat(42)}/`],
    ['whitespace', ` ${'A'.repeat(42)}`],
    ['trailing newline', `${'A'.repeat(43)}\n`],
    ['empty', ''],
  ])('rejects %s', (_label, value) => {
    expect(isValidSessionToken(value)).toBe(false);
  });

  it.each([undefined, null, 43, ['A'.repeat(43)]])('rejects non-string %p', (value) => {
    expect(isValidSessionToken(value)).toBe(false);
  });
});
