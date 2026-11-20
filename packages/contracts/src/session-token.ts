// Session_Token utilities (design 3.4; Req 2.1, 2.6; security rules "Sessions and tokens").
// Browser-safe: Web Crypto via globalThis.crypto, no Buffer and no node:crypto.
import { SESSION_TOKEN_PATTERN } from './constants';

/** Number of random bytes in a Session_Token (256 bits). */
export const SESSION_TOKEN_BYTES = 32;

/** Length of a Session_Token: 32 bytes as unpadded base64url. */
export const SESSION_TOKEN_LENGTH = 43;

/** The part of Web Crypto the generator needs. Injectable for tests. */
export interface RandomSource {
  getRandomValues<T extends Uint8Array>(array: T): T;
}

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const BASE64URL_INDEX: ReadonlyMap<string, number> = new Map(
  [...BASE64URL_ALPHABET].map((char, index) => [char, index]),
);

/** Unpadded base64url encoding (RFC 4648 section 5). */
export function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const remaining = bytes.length - i;
    out += BASE64URL_ALPHABET.charAt(b0 >> 2);
    out += BASE64URL_ALPHABET.charAt(((b0 & 0x03) << 4) | (b1 >> 4));
    if (remaining > 1) out += BASE64URL_ALPHABET.charAt(((b1 & 0x0f) << 2) | (b2 >> 6));
    if (remaining > 2) out += BASE64URL_ALPHABET.charAt(b2 & 0x3f);
  }
  return out;
}

/**
 * Decodes unpadded base64url. Returns null for any character outside the alphabet or
 * an impossible length (length % 4 === 1). Trailing bits that do not fill a byte are dropped.
 */
export function decodeBase64Url(text: string): Uint8Array | null {
  if (text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 6) / 8));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const char of text) {
    const value = BASE64URL_INDEX.get(char);
    if (value === undefined) return null;
    buffer = ((buffer << 6) | value) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index] = (buffer >> bits) & 0xff;
      index += 1;
    }
  }
  return out;
}

/**
 * True exactly when `value` is a string of 43 characters from `[A-Za-z0-9_-]`
 * (SESSION_TOKEN_PATTERN). Pure; the Backend answers 400 MALFORMED_SESSION_TOKEN otherwise.
 */
export function isValidSessionToken(value: unknown): value is string {
  return typeof value === 'string' && SESSION_TOKEN_PATTERN.test(value);
}

function webCrypto(): RandomSource {
  const candidate = (globalThis as { crypto?: Partial<RandomSource> }).crypto;
  if (candidate === undefined || typeof candidate.getRandomValues !== 'function') {
    throw new Error('Web Crypto getRandomValues is not available');
  }
  return candidate as RandomSource;
}

/** New Session_Token: 32 random bytes from Web Crypto, unpadded base64url (43 characters). */
export function generateSessionToken(random: RandomSource = webCrypto()): string {
  const bytes = random.getRandomValues(new Uint8Array(SESSION_TOKEN_BYTES));
  return encodeBase64Url(bytes);
}
