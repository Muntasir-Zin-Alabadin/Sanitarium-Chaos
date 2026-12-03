import {
  ArgError,
  parseBody,
  parseExamineArgs,
  parseHeaders,
  parseReplayArgs,
  sanitizeUrl,
  validateUrl,
} from './args.js';

describe('validateUrl', () => {
  it('accepts http and https', () => {
    expect(validateUrl('http://example.com/a')).toContain('http://example.com');
    expect(validateUrl('https://example.com/a')).toContain('https://example.com');
  });

  it('rejects non-http(s) schemes', () => {
    expect(() => validateUrl('ftp://example.com')).toThrow(ArgError);
    expect(() => validateUrl('file:///etc/passwd')).toThrow(ArgError);
  });

  it('rejects unparseable input', () => {
    expect(() => validateUrl('not a url')).toThrow(ArgError);
  });

  it('rejects URLs with a username or password', () => {
    // Built at runtime so no `user:password@` literal sits in the source (secret scan).
    const withBoth = `https://${['user', 'pw'].join(':')}@example.com/a`;
    expect(() => validateUrl(withBoth)).toThrow(/credentials/);
    expect(() => validateUrl(`https://${'user'}@example.com/a`)).toThrow(ArgError);
  });
});

describe('sanitizeUrl', () => {
  it('keeps origin and path and drops query and hash', () => {
    expect(sanitizeUrl('https://example.com/a?token=1#x')).toEqual({
      url: 'https://example.com/a',
      dropped: true,
    });
    expect(sanitizeUrl('https://example.com/a')).toEqual({
      url: 'https://example.com/a',
      dropped: false,
    });
  });
});

describe('parseBody', () => {
  it('defaults to an empty object', () => {
    expect(parseBody(undefined)).toEqual({});
  });

  it('parses a JSON object', () => {
    expect(parseBody('{"a":1}')).toEqual({ a: 1 });
  });

  it('rejects invalid JSON', () => {
    expect(() => parseBody('{bad')).toThrow(ArgError);
  });

  it('rejects non-object JSON', () => {
    expect(() => parseBody('[1,2]')).toThrow(ArgError);
    expect(() => parseBody('"str"')).toThrow(ArgError);
    expect(() => parseBody('null')).toThrow(ArgError);
  });
});

describe('parseHeaders', () => {
  it('parses "Key: Value" entries', () => {
    expect(parseHeaders(['Authorization: Bearer x', 'X-Trace: 1'])).toEqual({
      Authorization: 'Bearer x',
      'X-Trace': '1',
    });
  });

  it('rejects entries without a colon', () => {
    expect(() => parseHeaders(['bad-header'])).toThrow(ArgError);
  });

  it('rejects an empty key', () => {
    expect(() => parseHeaders([': value'])).toThrow(ArgError);
  });
});

describe('parseExamineArgs', () => {
  it('parses url, method, body, headers and replay flag', () => {
    const options = parseExamineArgs([
      'https://example.com/api',
      '--method',
      'patch',
      '--body',
      '{"x":1}',
      '--header',
      'A: b',
      '--replay-crash',
    ]);
    expect(options.url).toContain('https://example.com/api');
    expect(options.method).toBe('PATCH');
    expect(options.body).toEqual({ x: 1 });
    expect(options.headers).toEqual({ A: 'b' });
    expect(options.replayCrash).toBe(true);
  });

  it('defaults method to POST, body to {} and replay to false', () => {
    const options = parseExamineArgs(['https://example.com']);
    expect(options.method).toBe('POST');
    expect(options.body).toEqual({});
    expect(options.replayCrash).toBe(false);
  });

  it('requires a URL positional', () => {
    expect(() => parseExamineArgs([])).toThrow(ArgError);
  });

  it('rejects more than one positional', () => {
    expect(() => parseExamineArgs(['https://a.com', 'https://b.com'])).toThrow(ArgError);
  });
});

describe('parseReplayArgs', () => {
  it('defaults both options and parses --morgue and --base-url', () => {
    expect(parseReplayArgs([])).toEqual({ morguePath: undefined, baseUrl: undefined });
    expect(
      parseReplayArgs(['--morgue', 'ci/morgue.json', '--base-url', 'http://localhost:8080']),
    ).toEqual({ morguePath: 'ci/morgue.json', baseUrl: 'http://localhost:8080/' });
  });

  it('rejects a non-http base url, positionals and unknown flags', () => {
    expect(() => parseReplayArgs(['--base-url', 'ftp://x'])).toThrow(ArgError);
    expect(() => parseReplayArgs(['http://x'])).toThrow(ArgError);
    expect(() => parseReplayArgs(['--nope'])).toThrow(ArgError);
  });
});
