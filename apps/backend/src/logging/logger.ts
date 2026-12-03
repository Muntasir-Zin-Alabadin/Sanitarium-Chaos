// Redacting structured logger (design 10; Req 23.5, 2.8; security steering "Secrets").
//
// - Fixed redaction paths for x-session-token, authorization and cookie headers.
// - Any key matching LOG_REDACT_KEY_PATTERN (the Redactor key pattern) has its value replaced.
// - Exact-string scrubbing of the DATABASE_URL* and GEMINI_API_KEY values, and of any
//   43-character base64url run (the Session_Token shape), on every written line.
// - Every written line then passes through the Redactor text rules (design 4.2, Req 16.1,
//   16.8), so emails, phone numbers, bearer tokens and keys in messages or errors are removed.
// - The HTTP serializers log only id, method, route template, status and a session
//   reference (first 8 hex characters of the token hash). Never headers or bodies.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isValidSessionToken } from '@sanitarium/contracts';
import { type DestinationStream, type Logger, type LoggerOptions, pino } from 'pino';
import { type HttpLogger, pinoHttp } from 'pino-http';
import type { AppConfig } from '../config/app-config';
import { SECRET_ENV_KEYS } from '../config/env.schema';
import { generateRequestId } from '../http/request-id';
import { REDACT_KEY_PATTERN, REDACTED, redactor } from '../redaction/redactor';
import { hashSessionToken, sessionHashReference } from '../session/session-token-hash';

export { REDACTED };

/** Keys whose values never reach a log line (design 4.2 Redactor key pattern). */
export const LOG_REDACT_KEY_PATTERN = REDACT_KEY_PATTERN;

/** Fixed pino redaction paths (design 10). */
export const LOG_REDACT_PATHS = [
  'req.headers["x-session-token"]',
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'headers["x-session-token"]',
  'headers.authorization',
  'headers.cookie',
];

/** A Session_Token-shaped run: 43 base64url characters not inside a longer run. */
const TOKEN_LIKE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;
const MAX_REDACT_DEPTH = 8;

/** Values of the secret variables (exact strings, plus their JSON-escaped forms). */
export function secretValues(config: AppConfig): string[] {
  const out = new Set<string>();
  for (const key of SECRET_ENV_KEYS) {
    const value = config[key];
    if (typeof value !== 'string' || value.length < 8) continue;
    out.add(value);
    out.add(JSON.stringify(value).slice(1, -1));
  }
  // Longest first, so a value that contains another is removed whole.
  return [...out].sort((a, b) => b.length - a.length);
}

/** Removes every secret value and Session_Token-shaped run from a serialized line. */
export function scrubLine(line: string, secrets: readonly string[]): string {
  let out = line;
  for (const secret of secrets) {
    if (out.includes(secret)) out = out.split(secret).join(REDACTED);
  }
  return out.replace(TOKEN_LIKE, REDACTED);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Copy of `value` where every key matching LOG_REDACT_KEY_PATTERN has its value
 * replaced. Walks plain objects and arrays only; never mutates the input.
 */
export function redactKeys(value: unknown, depth = 0): unknown {
  if (depth > MAX_REDACT_DEPTH) return value;
  if (Array.isArray(value)) return value.map((item) => redactKeys(item, depth + 1));
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    out[key] = LOG_REDACT_KEY_PATTERN.test(key) ? REDACTED : redactKeys(value[key], depth + 1);
  }
  return out;
}

/** First 8 hex characters of the SHA-256 of a well-formed Session_Token header. */
export function sessionReference(req: IncomingMessage): string | undefined {
  const header = req.headers['x-session-token'];
  if (!isValidSessionToken(header)) return undefined;
  return sessionHashReference(hashSessionToken(header));
}

export function createRootLogger(config: AppConfig, destination?: DestinationStream): Logger {
  const secrets = secretValues(config);
  const options: LoggerOptions = {
    level: config.LOG_LEVEL,
    redact: { paths: LOG_REDACT_PATHS, censor: REDACTED },
    formatters: { log: (object) => redactKeys(object) as Record<string, unknown> },
    hooks: { streamWrite: (line) => redactor.sanitizeText(scrubLine(line, secrets)) },
    serializers: { err: serializeError },
  };
  return destination === undefined ? pino(options) : pino(options, destination);
}

const MAX_ERR_MESSAGE = 200;

/**
 * The `err` serializer: only name, code and a redacted message cut to 200 characters.
 * Prisma `meta`, `query`, parameters, stack and any other property are never logged.
 */
export function serializeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { type: 'NonError' };
  const code: unknown = (err as { code?: unknown }).code;
  const message = redactor.sanitizeText(String(err.message)).slice(0, MAX_ERR_MESSAGE);
  return {
    type: err.name,
    ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
    message,
  };
}

/** Std-serialized request/response objects keep the original under `raw`. */
interface Wrapped<T> {
  readonly raw?: T;
  readonly id?: unknown;
}

function routeTemplate(req: IncomingMessage | undefined): string | null {
  const route: unknown = (req as { route?: { path?: unknown } } | undefined)?.route?.path;
  return typeof route === 'string' ? route : null;
}

/**
 * HTTP access logging middleware. It assigns the request id (and X-Request-Id) before
 * the body parser runs, so 413 and malformed-JSON responses carry it too.
 */
export function createHttpLogger(rootLogger: Logger): HttpLogger {
  return pinoHttp({
    logger: rootLogger,
    genReqId: generateRequestId,
    customLogLevel: (_req, res, err) => {
      if (err !== undefined || res.statusCode >= 500) return 'error';
      return res.statusCode >= 400 ? 'warn' : 'info';
    },
    serializers: {
      req: (req: Wrapped<IncomingMessage>) => {
        const raw = req.raw;
        return {
          id: req.id,
          method: raw?.method,
          session: raw === undefined ? undefined : sessionReference(raw),
        };
      },
      res: (res: Wrapped<ServerResponse>) => {
        const raw = res.raw;
        return { statusCode: raw?.statusCode, route: routeTemplate(raw?.req) };
      },
    },
  });
}
