import { sendRequest, type FetchLike } from './http.js';

describe('sendRequest', () => {
  it('returns the status on success and serializes the JSON body', async () => {
    let seenBody: string | undefined;
    const fakeFetch: FetchLike = async (_url, init) => {
      seenBody = init.body;
      return { status: 201 };
    };
    const result = await sendRequest(
      'https://example.com',
      'POST',
      { 'x-test': '1' },
      { a: 1 },
      { fetch: fakeFetch, now: () => 0 },
    );
    expect(result).toEqual({ ok: true, status: 201, durationMs: 0 });
    expect(seenBody).toBe('{"a":1}');
  });

  it('never follows redirects and records a 3xx as a status', async () => {
    let seenRedirect: string | undefined;
    const fakeFetch: FetchLike = async (_url, init) => {
      seenRedirect = init.redirect;
      return { status: 302 };
    };
    const result = await sendRequest(
      'https://example.com',
      'POST',
      {},
      {},
      {
        fetch: fakeFetch,
        now: () => 0,
      },
    );
    expect(seenRedirect).toBe('manual');
    expect(result).toEqual({ ok: true, status: 302, durationMs: 0 });
  });

  it('reports only the error name for a transport error, without throwing', async () => {
    const fakeFetch: FetchLike = async () => {
      throw new Error('ECONNREFUSED https://example.com/x?token=abc');
    };
    const result = await sendRequest(
      'https://example.com',
      'POST',
      {},
      {},
      { fetch: fakeFetch, now: () => 0 },
    );
    expect(result).toEqual({ ok: false, error: 'Error', durationMs: 0 });
  });

  it('reports a timeout when the request is aborted', async () => {
    const fakeFetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const result = await sendRequest(
      'https://example.com',
      'POST',
      {},
      {},
      { fetch: fakeFetch, now: () => 0, timeoutMs: 5 },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('timed out');
    }
  });
});
