import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { loadConfig } from '../config/app-config';
import { MINIMAL_TEST_ENV } from '../config/test-env.fixture';
import {
  createRootLogger,
  REDACTED,
  redactKeys,
  scrubLine,
  secretValues,
  serializeError,
  sessionReference,
} from './logger';

// Secrets are built at runtime so no secret-looking literal is committed.
const randomSecret = (): string => randomBytes(18).toString('hex');
const sessionToken = (): string => randomBytes(32).toString('base64url');

function configWithSecrets() {
  const dbPassword = randomSecret();
  const geminiKey = randomSecret();
  // Joined at runtime so the source holds no `user:password@` URL for the secret scan.
  const databaseUrl = ['postgresql://app', dbPassword].join(':') + '@db.example/sanitarium';
  const config = loadConfig({
    ...MINIMAL_TEST_ENV,
    DATABASE_URL: databaseUrl,
    DATABASE_URL_UNPOOLED: databaseUrl.replace('db.example', 'direct.example'),
    GEMINI_API_KEY: geminiKey,
    LOG_LEVEL: 'info',
  }).config;
  return { config, databaseUrl, geminiKey };
}

describe('scrubLine and secretValues', () => {
  it('removes exact DATABASE_URL* and GEMINI_API_KEY values', () => {
    const { config, databaseUrl, geminiKey } = configWithSecrets();
    const line = scrubLine(
      `a ${databaseUrl} b ${geminiKey} c ${config.DATABASE_URL_UNPOOLED}`,
      secretValues(config),
    );
    expect(line).not.toContain(databaseUrl);
    expect(line).not.toContain(geminiKey);
    expect(line).not.toContain(config.DATABASE_URL_UNPOOLED);
    expect(line).toContain(REDACTED);
  });

  it('removes Session_Token-shaped runs but keeps UUIDs and 64-char hashes', () => {
    const token = sessionToken();
    const uuid = '0b6f1c1e-6a4c-4f7e-9d55-3f1f2b1d9a10';
    const hash = createHash('sha256').update('x').digest('hex');
    const line = scrubLine(`t=${token} id=${uuid} h=${hash}`, []);
    expect(line).not.toContain(token);
    expect(line).toContain(uuid);
    expect(line).toContain(hash);
  });
});

describe('redactKeys', () => {
  it('replaces values of secret-looking keys at any depth without mutating the input', () => {
    const input = {
      password: 'p',
      nested: { apiKey: 'k', 'x-session-token': 't', list: [{ secret: 's', ok: 1 }] },
      authorization: 'Bearer b',
      cookie: 'c',
      safe: 'v',
    };
    const before = JSON.stringify(input);
    expect(JSON.parse(JSON.stringify(redactKeys(input)))).toEqual({
      password: REDACTED,
      nested: {
        apiKey: REDACTED,
        'x-session-token': REDACTED,
        list: [{ secret: REDACTED, ok: 1 }],
      },
      authorization: REDACTED,
      cookie: REDACTED,
      safe: 'v',
    });
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('sessionReference', () => {
  it('is the first 8 hex characters of the SHA-256 of a well-formed token', () => {
    const token = sessionToken();
    const req = { headers: { 'x-session-token': token } } as unknown as IncomingMessage;
    const expected = createHash('sha256').update(token).digest('hex').slice(0, 8);
    expect(sessionReference(req)).toBe(expected);
  });

  it('is undefined for a missing or malformed token', () => {
    expect(sessionReference({ headers: {} } as IncomingMessage)).toBeUndefined();
    expect(
      sessionReference({ headers: { 'x-session-token': 'short' } } as unknown as IncomingMessage),
    ).toBeUndefined();
  });
});

describe('createRootLogger', () => {
  it('never writes planted secrets, tokens or secret-keyed values', () => {
    const { config, databaseUrl, geminiKey } = configWithSecrets();
    const token = sessionToken();
    const lines: string[] = [];
    const logger = createRootLogger(config, { write: (line: string) => void lines.push(line) });

    logger.info(
      {
        req: {
          headers: { 'x-session-token': token, authorization: 'Bearer abc', cookie: 'sid=1' },
        },
      },
      'headers',
    );
    const plantedPassword = randomSecret();
    const plantedApiKey = randomSecret();
    logger.info({ password: plantedPassword, nested: { apiKey: plantedApiKey } }, 'keys');
    logger.error(
      { err: new Error(`connect failed ${databaseUrl} key=${geminiKey} token ${token}`) },
      'boom',
    );

    const output = lines.join('');
    expect(lines).toHaveLength(3);
    for (const planted of [
      databaseUrl,
      geminiKey,
      token,
      'Bearer abc',
      'sid=1',
      plantedPassword,
      plantedApiKey,
    ]) {
      expect(output).not.toContain(planted);
    }
    expect(output).toContain('connect failed');
  });

  it('passes every line through the Redactor text rules and keeps it valid JSON', () => {
    const { config } = configWithSecrets();
    const lines: string[] = [];
    const logger = createRootLogger(config, { write: (line: string) => void lines.push(line) });
    const email = ['syn.user', 'example.test'].join('@');
    const bearer = ['Bearer', randomSecret()].join(' ');

    logger.warn({ detail: `from ${email}` }, `header ${bearer}`);

    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(line).not.toContain(email);
    expect(line).not.toContain(bearer);
    expect(() => JSON.parse(line) as unknown).not.toThrow();
  });
});

describe('serializeError', () => {
  it('keeps only name, code and a message cut to 200 characters (no meta, query, stack)', () => {
    const err = Object.assign(new Error('x'.repeat(500)), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      meta: { target: ['secret_column'] },
      query: 'SELECT secret FROM t WHERE a = $1',
      params: ['secret-param'],
    });
    const out = serializeError(err);
    expect(Object.keys(out).sort()).toEqual(['code', 'message', 'type']);
    expect(out['type']).toBe('PrismaClientKnownRequestError');
    expect(out['code']).toBe('P2002');
    expect((out['message'] as string).length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(out)).not.toContain('secret');
  });
});
