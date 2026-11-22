import { randomBytes } from 'node:crypto';
import type { JsonValue } from '@sanitarium/contracts';

import { SEEDS } from '../demo-lab/seed-registry';
import { REDACTED, SECRET_TEXT_RULES, redactor } from './redactor';

// Fake secrets are joined at runtime so the source holds no secret-shaped literal.
const join = (...parts: string[]): string => parts.join('');
const hex = (bytes: number): string => randomBytes(bytes).toString('hex');

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

function matchingRules(text: string): string[] {
  return SECRET_TEXT_RULES.filter((rule) => {
    const fresh = new RegExp(rule.pattern.source, rule.pattern.flags);
    return [...text.matchAll(fresh)].some((m) => rule.replace(m[0], ...m.slice(1)) !== m[0]);
  }).map((rule) => rule.name);
}

describe('redactor.sanitizeText', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['email', join('contact syn.user', '@', 'example.test now')],
    ['E.164 phone', join('call +1', '4155550123 today')],
    ['separated phone', join('call (415) 555', '-0123 today')],
    ['bearer token', join('Authorization: Bear', 'er abc.DEF-123_xyz')],
    ['JWT-like triple', join('jwt ey', 'JhbGciOi.eyJzdWIi.c2lnbmF0dXJl end')],
    ['Google API key', join('key AI', 'za', 'A'.repeat(20), '0'.repeat(15))],
    ['sk- key', join('key s', 'k-', 'a1'.repeat(12))],
    ['long hex run', join('hash ', hex(20))],
    ['credential URL', join('postgresql://app', ':', 'pw', hex(4), '@db.example/x')],
  ];

  it.each(cases)('removes a %s', (_name, text) => {
    const out = redactor.sanitizeText(text);
    expect(out).toContain(REDACTED);
    expect(matchingRules(out)).toEqual([]);
  });

  it('keeps the URL scheme and host of a credential URL', () => {
    const out = redactor.sanitizeText(join('https://u', ':', 'p', hex(4), '@host.example/x'));
    expect(out).toBe(`https://${REDACTED}@host.example/x`);
  });

  it('keeps UUIDs, letter-only runs and plain prose', () => {
    const text =
      'id 0b6f1c1e-6a4c-4f7e-9d55-3f1f2b1d9a10 path /srv/demo_lab/ledger/transfer_service_module ok';
    expect(redactor.sanitizeText(text)).toBe(text);
  });

  it('leaves every synthetic Demo_Lab stack trace unchanged', () => {
    for (const seed of SEEDS) {
      const template = seed.primaryVulnerability.untreated.stackTraceTemplate;
      expect(redactor.sanitizeText(template)).toBe(template);
    }
  });
});

describe('redactor.sanitize', () => {
  it('replaces secret-keyed values, scans strings and keeps structure without mutating', () => {
    const input = deepFreeze({
      username: 'syn_user',
      password: join('pw', hex(4)),
      nested: { apiKey: hex(8), note: join('mail syn', '@', 'example.test'), n: 3 },
      list: [{ cookie: 'sid=1', ok: true }, null],
    } satisfies JsonValue);
    const before = JSON.stringify(input);

    expect(redactor.sanitize(input)).toEqual({
      username: 'syn_user',
      password: REDACTED,
      nested: { apiKey: REDACTED, note: `mail ${REDACTED}`, n: 3 },
      list: [{ cookie: REDACTED, ok: true }, null],
    });
    expect(JSON.stringify(input)).toBe(before);
  });

  it('keeps a __proto__ key as an own property without changing the prototype', () => {
    const input = JSON.parse('{"__proto__":{"polluted":"yes"},"a":1}') as JsonValue;
    const out = redactor.sanitize(input) as Record<string, unknown>;
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.hasOwn(out, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('is idempotent on a mixed value', () => {
    const input: JsonValue = {
      text: join('Bear', 'er ', hex(12), ' and +4', '4207946', '0958'),
      token: 'x',
    };
    const once = redactor.sanitize(input);
    expect(redactor.sanitize(once)).toEqual(once);
  });
});
