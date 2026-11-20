import { randomBytes } from 'node:crypto';
import { encodeBase64Url, generateSessionToken, isValidSessionToken } from '@sanitarium/contracts';
import {
  hashSessionToken,
  SESSION_REFERENCE_LENGTH,
  SESSION_TOKEN_HASH_LENGTH,
  sessionHashReference,
} from './session-token-hash';

// Same rule as the `session_token_hash_chk` constraint in migration 0001_init.
const TOKEN_HASH_SHAPE = /^[0-9a-f]{64}$/;

describe('hashSessionToken', () => {
  it('is the lowercase hex SHA-256 of the UTF-8 input (FIPS 180-2 "abc" vector)', () => {
    expect(hashSessionToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('gives a 64-character hash that matches the database check and differs from the token', () => {
    // Tokens are generated at runtime so no token-shaped literal is committed.
    const token = generateSessionToken();
    const hash = hashSessionToken(token);
    expect(hash).toHaveLength(SESSION_TOKEN_HASH_LENGTH);
    expect(hash).toMatch(TOKEN_HASH_SHAPE);
    expect(hash).not.toContain(token);
    expect(hashSessionToken(token)).toBe(hash);
    expect(hashSessionToken(generateSessionToken())).not.toBe(hash);
  });
});

describe('sessionHashReference', () => {
  it('keeps only the first 8 hex characters', () => {
    const hash = hashSessionToken(generateSessionToken());
    expect(sessionHashReference(hash)).toBe(hash.slice(0, SESSION_REFERENCE_LENGTH));
    expect(sessionHashReference(hash)).toHaveLength(8);
  });
});

describe('contracts token encoding on Node', () => {
  it('matches Node base64url for 32 random bytes and passes the validator', () => {
    const bytes = randomBytes(32);
    const token = encodeBase64Url(new Uint8Array(bytes));
    expect(token).toBe(bytes.toString('base64url'));
    expect(isValidSessionToken(token)).toBe(true);
  });
});
