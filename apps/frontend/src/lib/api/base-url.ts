// Public Backend origin (Req 21.4, 21.12, 22.1, 22.2; design 3.2.3).
// NEXT_PUBLIC_API_BASE_URL must be an https origin with no path, query, fragment,
// credentials or trailing slash. Plain http is allowed only for localhost.
// This file has no imports so next.config.ts can load it at build time.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export type ApiBaseUrlResult = { ok: true; origin: string } | { ok: false; reason: string };

/** Pure check of a NEXT_PUBLIC_API_BASE_URL value. */
export function parseApiBaseUrl(raw: string | undefined): ApiBaseUrlResult {
  if (raw === undefined || raw.trim() === '') {
    return { ok: false, reason: 'NEXT_PUBLIC_API_BASE_URL is missing' };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'NEXT_PUBLIC_API_BASE_URL is not a valid URL' };
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    return {
      ok: false,
      reason: 'NEXT_PUBLIC_API_BASE_URL must use https (http only for localhost)',
    };
  }
  // url.origin drops credentials, path, query and fragment and has no trailing
  // slash, so any difference means the value is not a bare origin.
  if (url.origin !== raw) {
    return {
      ok: false,
      reason:
        'NEXT_PUBLIC_API_BASE_URL must be a bare origin (no path, query, credentials or trailing slash)',
    };
  }
  return { ok: true, origin: url.origin };
}

/**
 * The validated API origin. Next.js inlines `process.env.NEXT_PUBLIC_API_BASE_URL`
 * at build time, so the property access must stay literal.
 */
export function getApiBaseUrl(): string {
  const result = parseApiBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL);
  if (!result.ok) throw new Error(result.reason);
  return result.origin;
}
