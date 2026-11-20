// Session_Token_Hash (design 3.4; Req 2.8, 20.3; security rules "Sessions and tokens").
// The Backend stores and looks up only this hash, never the raw token. A fast hash is
// adequate because the token carries 256 random bits.
import { createHash } from 'node:crypto';

/** Length of a Session_Token_Hash: SHA-256 as lowercase hex. */
export const SESSION_TOKEN_HASH_LENGTH = 64;

/** Hex characters of the hash that logs may show. */
export const SESSION_REFERENCE_LENGTH = 8;

/** Lowercase hex SHA-256 of the token's UTF-8 bytes (matches `token_hash char(64)`). */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** The only part of a Session_Token_Hash that may appear in logs: its first 8 hex characters. */
export function sessionHashReference(tokenHash: string): string {
  return tokenHash.slice(0, SESSION_REFERENCE_LENGTH);
}
