// HTTP transport for the CLI. Uses the native global fetch (Node >= 22) with an
// AbortController timeout. No runtime dependencies.

/** Per-request timeout. Each request aborts after this many milliseconds. */
export const REQUEST_TIMEOUT_MS = 10_000;

/** The outcome of one request: either an HTTP response status or a transport error. */
export type RequestOutcome =
  | { readonly ok: true; readonly status: number; readonly durationMs: number }
  | { readonly ok: false; readonly error: string; readonly durationMs: number };

/** The subset of `fetch` the CLI uses, so tests can inject a fake. */
export type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<{ status: number }>;

/**
 * Send one request with a 10 s AbortController timeout. Never throws: transport
 * failures (including a timeout) are returned as `{ ok: false }`.
 */
export async function sendRequest(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  deps: { fetch: FetchLike; now: () => number; timeoutMs?: number } = {
    fetch: fetch as unknown as FetchLike,
    now: () => Date.now(),
  },
): Promise<RequestOutcome> {
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = deps.now();
  try {
    const response = await deps.fetch(url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return { ok: true, status: response.status, durationMs: deps.now() - start };
  } catch (err) {
    const aborted = controller.signal.aborted;
    const message = aborted
      ? `request timed out after ${timeoutMs} ms`
      : err instanceof Error
        ? err.message
        : String(err);
    return { ok: false, error: message, durationMs: deps.now() - start };
  } finally {
    clearTimeout(timer);
  }
}
