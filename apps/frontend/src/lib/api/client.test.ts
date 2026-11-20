import { SESSION_TOKEN_HEADER, generateSessionToken } from '@sanitarium/contracts';
import { ApiError } from './api-error';
import { createApiClient } from './client';

const BASE = 'https://api.example.test';
const PATIENT = '3f2b8c1e-5d4a-4b6c-8e9f-0a1b2c3d4e5f';
const token = generateSessionToken();

const treatment = {
  alreadyApplied: false,
  treatment: {
    state: 'TREATED',
    version: 1,
    resetEpoch: 0,
    treatmentTitle: 'Guard the ledger transfer',
    resolves: 'Unhandled negative amount',
  },
};

interface Recorded {
  url: string;
  init: RequestInit;
}

/** Fetch stand-in that answers from a queue and records each request. */
function fakeFetch(...responses: Array<Response | 'hang'>) {
  const calls: Recorded[] = [];
  const impl = (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift() ?? 'hang';
    if (next !== 'hang') return Promise.resolve(next);
    return new Promise<Response>((_, reject) => {
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      );
    });
  };
  const call = (index: number): Recorded => {
    const recorded = calls[index];
    if (recorded === undefined) throw new Error(`no request ${index}`);
    return recorded;
  };
  return { calls, call, fetch: impl as unknown as typeof fetch };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

function client(fetchImpl: typeof fetch, getToken: () => string | null = () => token) {
  return createApiClient({
    baseUrl: BASE,
    getToken,
    fetch: fetchImpl,
    timeouts: { defaultMs: 50 },
  });
}

describe('createApiClient', () => {
  it('posts to the absolute origin with the token only in X-Session-Token', async () => {
    const f = fakeFetch(json(200, treatment));
    const result = await client(f.fetch).applyTreatment(PATIENT);

    expect(result).toEqual(treatment);
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.call(0);
    expect(url).toBe(`${BASE}/patients/${PATIENT}/treatment`);
    expect(url).not.toContain(token);
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{}');
    expect(init.credentials).toBe('omit');
    const headers = init.headers as Record<string, string>;
    expect(headers[SESSION_TOKEN_HEADER]).toBe(token);
    expect(Object.values(headers).filter((v) => v.includes(token))).toHaveLength(1);
  });

  it('sends no token to the readiness probe', async () => {
    const f = fakeFetch(json(200, { status: 'ready', migrationHead: '0001_init' }));
    await expect(client(f.fetch, () => null).probeReady()).resolves.toEqual({
      status: 'ready',
      migrationHead: '0001_init',
    });
    const headers = f.call(0).init.headers as Record<string, string>;
    expect(headers[SESSION_TOKEN_HEADER]).toBeUndefined();
    expect(f.call(0).url).toBe(`${BASE}/health/ready`);
  });

  it('rejects a body that does not match its contracts schema', async () => {
    const f = fakeFetch(json(200, { ...treatment, extra: true }));
    await expect(client(f.fetch).applyTreatment(PATIENT)).rejects.toMatchObject({
      kind: 'invalid_response',
      status: 200,
    });
  });

  it('parses the error envelope and Retry-After', async () => {
    const envelope = {
      error: {
        code: 'CAPACITY',
        message: 'All examination slots are busy',
        limit: {
          scope: 'global',
          name: 'examination_slots',
          store: 'database',
          limit: 2,
          windowSeconds: 0,
        },
        retryAfterSeconds: 30,
      },
      requestId: 'req-1',
    };
    const f = fakeFetch(json(503, envelope, { 'Retry-After': '30' }));
    const err = await client(f.fetch)
      .startExamination({ patientId: PATIENT, clientRequestId: PATIENT })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      kind: 'http',
      status: 503,
      code: 'CAPACITY',
      requestId: 'req-1',
      retryAfterSeconds: 30,
    });
    expect((err as ApiError).message).not.toContain(token);
  });

  it('reports an http error without a code when the body is not an envelope', async () => {
    const f = fakeFetch(new Response('Bad Gateway', { status: 502 }));
    await expect(client(f.fetch).applyTreatment(PATIENT)).rejects.toMatchObject({
      kind: 'http',
      status: 502,
      code: undefined,
    });
  });

  it('times out a write once and does not retry it', async () => {
    const f = fakeFetch('hang');
    await expect(client(f.fetch).resetPatient(PATIENT)).rejects.toMatchObject({ kind: 'timeout' });
    expect(f.calls).toHaveLength(1);
  });

  it('retries a GET once after a timeout', async () => {
    const f = fakeFetch('hang', json(200, [treatment]));
    // Wrong shape on purpose: proves the second attempt happened and was parsed.
    await expect(client(f.fetch).listPatients()).rejects.toMatchObject({
      kind: 'invalid_response',
    });
    expect(f.calls).toHaveLength(2);
  });

  it('maps a fetch rejection to a network error', async () => {
    const failing = (() =>
      Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
    await expect(client(failing).applyTreatment(PATIENT)).rejects.toMatchObject({
      kind: 'network',
    });
  });

  it('sends nothing without a valid token', async () => {
    const f = fakeFetch(json(200, treatment));
    await expect(client(f.fetch, () => null).applyTreatment(PATIENT)).rejects.toMatchObject({
      kind: 'no_session_token',
    });
    expect(f.calls).toHaveLength(0);
  });

  it('uses the 105 s Examination timeout by default', async () => {
    const f = fakeFetch('hang');
    jest.useFakeTimers();
    try {
      const pending = createApiClient({ baseUrl: BASE, getToken: () => token, fetch: f.fetch })
        .startExamination({ patientId: PATIENT, clientRequestId: PATIENT })
        .catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(104_999);
      expect(f.call(0).init.signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({ kind: 'timeout' });
    } finally {
      jest.useRealTimers();
    }
  });
});
