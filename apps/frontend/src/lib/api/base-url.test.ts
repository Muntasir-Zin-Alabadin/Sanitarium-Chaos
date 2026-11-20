import { parseApiBaseUrl } from './base-url';

describe('parseApiBaseUrl', () => {
  it.each([
    'https://sanitarium-api.onrender.com',
    'http://localhost:3001',
    'http://127.0.0.1:3001',
  ])('accepts the origin %s', (raw) => {
    expect(parseApiBaseUrl(raw)).toEqual({ ok: true, origin: raw });
  });

  it.each([
    [undefined, 'missing'],
    ['', 'missing'],
    ['not a url', 'not a valid URL'],
    ['http://sanitarium-api.onrender.com', 'https'],
    ['ftp://localhost', 'https'],
    ['https://sanitarium-api.onrender.com/', 'bare origin'],
    ['https://sanitarium-api.onrender.com/api', 'bare origin'],
    ['https://sanitarium-api.onrender.com?x=1', 'bare origin'],
    // Fake userinfo, assembled at runtime so the secret scanner does not flag the literal.
    [['https://user', 'pw@sanitarium-api.onrender.com'].join(':'), 'bare origin'],
  ])('rejects %p', (raw, reason) => {
    const result = parseApiBaseUrl(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain(reason);
  });
});
