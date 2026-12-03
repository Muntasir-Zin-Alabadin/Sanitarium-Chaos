// Command-line argument parsing for `sanitarium examine`.
//
// Uses node:util parseArgs. Parsing and validation are kept here, separate from
// I/O, so they can be unit tested without spawning a process or making requests.

import { parseArgs } from 'node:util';

/** The parsed and validated options for one `examine` run. */
export interface ExamineOptions {
  readonly url: string;
  readonly method: string;
  readonly body: Record<string, unknown>;
  readonly headers: Record<string, string>;
  readonly replayCrash: boolean;
}

/** Raised for any invalid argument. The CLI turns this into an exit code 2. */
export class ArgError extends Error {}

const DEFAULT_METHOD = 'POST';

/** Only http and https targets are allowed. Anything else is rejected. */
export function validateUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ArgError('Invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ArgError(`URL must use http or https, got "${parsed.protocol}"`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new ArgError(
      'URL must not contain credentials (user:password@). Use --header for authentication.',
    );
  }
  return parsed.toString();
}

/**
 * The form of a URL that is safe to show and save: origin + pathname only.
 * `dropped` is true when a query string or fragment was removed.
 */
export function sanitizeUrl(raw: string): { readonly url: string; readonly dropped: boolean } {
  const parsed = new URL(raw);
  return {
    url: `${parsed.origin}${parsed.pathname}`,
    dropped: parsed.search !== '' || parsed.hash !== '',
  };
}

/** Parse a `--body` JSON string into an object. Rejects non-object JSON. */
export function parseBody(raw: string | undefined): Record<string, unknown> {
  if (raw === undefined) {
    return {};
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ArgError(`--body must be valid JSON, got: ${raw}`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ArgError('--body must be a JSON object');
  }
  return value as Record<string, unknown>;
}

/** Parse repeatable `--header "Key: Value"` entries into a header map. */
export function parseHeaders(raw: string[]): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const entry of raw) {
    const separator = entry.indexOf(':');
    if (separator === -1) {
      throw new ArgError(`--header must be in "Key: Value" form, got: ${entry}`);
    }
    const key = entry.slice(0, separator).trim();
    const value = entry.slice(separator + 1).trim();
    if (key === '') {
      throw new ArgError(`--header has an empty key: ${entry}`);
    }
    headers[key] = value;
  }
  return headers;
}

/**
 * Parse the `examine` subcommand arguments (everything after `examine`).
 * Expects exactly one positional: the target URL.
 */
export function parseExamineArgs(argv: readonly string[]): ExamineOptions {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv as string[],
      allowPositionals: true,
      options: {
        method: { type: 'string' },
        body: { type: 'string' },
        header: { type: 'string', multiple: true },
        'replay-crash': { type: 'boolean', default: false },
      },
    });
  } catch (err) {
    throw new ArgError(err instanceof Error ? err.message : String(err));
  }

  const { positionals, values } = parsed;
  if (positionals.length === 0) {
    throw new ArgError('Missing target URL. Usage: sanitarium examine <url>');
  }
  if (positionals.length > 1) {
    throw new ArgError(`Expected a single URL, got ${positionals.length} positional arguments`);
  }

  return {
    url: validateUrl(positionals[0] as string),
    method: (values.method ?? DEFAULT_METHOD).toUpperCase(),
    body: parseBody(values.body),
    headers: parseHeaders(values.header ?? []),
    replayCrash: values['replay-crash'] === true,
  };
}

/** The parsed options for one `replay` run (the CI regression gate). */
export interface ReplayOptions {
  /** Morgue file path. Undefined: `.sanitarium-morgue.json` in the cwd. */
  readonly morguePath: string | undefined;
  /** Replay each entry's path against this origin instead of its stored url. */
  readonly baseUrl: string | undefined;
}

/** Parse the `replay` subcommand arguments (everything after `replay`). No positionals. */
export function parseReplayArgs(argv: readonly string[]): ReplayOptions {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv as string[],
      allowPositionals: false,
      options: {
        morgue: { type: 'string' },
        'base-url': { type: 'string' },
      },
    });
  } catch (err) {
    throw new ArgError(err instanceof Error ? err.message : String(err));
  }
  const { values } = parsed;
  if (values.morgue !== undefined && values.morgue.trim() === '') {
    throw new ArgError('--morgue must be a file path');
  }
  const rawBase = values['base-url'];
  return {
    morguePath: values.morgue,
    baseUrl: rawBase === undefined ? undefined : validateUrl(rawBase),
  };
}
