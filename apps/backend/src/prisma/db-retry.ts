// Bounded retry for connection-class database errors (design 3.3 item 5, 3.10; Req 24.5).
//
// Rules (tech steering):
// - Retry only connection-class errors: Prisma P1001 (cannot reach the server), P1002
//   (server reached but timed out), P2024 (pool timeout), their driver adapter forms
//   (`DatabaseNotReachable`, `SocketTimeout`), socket timeouts and the per-attempt
//   timeout below. Everything else fails at once.
// - Retry only before any write. The operation calls `attempt.markWrite()` before its
//   first write; after that, no error is retried, so a write is never repeated.

/** Prisma error codes treated as connection-class. */
export const RETRYABLE_PRISMA_CODES: ReadonlySet<string> = new Set(['P1001', 'P1002', 'P2024']);

/**
 * Driver adapter error kinds that correspond to those codes. With a driver adapter,
 * a failed raw query surfaces as P2010 whose `meta.driverAdapterError.cause.kind` holds
 * the kind (observed with @prisma/adapter-pg 7.10.1 against a closed port).
 */
export const RETRYABLE_ADAPTER_KINDS: ReadonlySet<string> = new Set([
  'DatabaseNotReachable',
  'SocketTimeout',
]);

/** Node socket error codes for "server not reachable yet" and socket timeouts. */
export const RETRYABLE_SOCKET_CODES: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ETIMEDOUT']);

/** Default policy for request paths: 4 attempts, waits of 0.5 s, 1 s, 2 s between them. */
export const DEFAULT_DB_RETRY = { attempts: 4, delaysMs: [500, 1000, 2000] } as const;

/** Readiness policy (design 3.10): 3 attempts, waits of 0.5 s and 1 s, 5 s per attempt. */
export const READINESS_DB_RETRY = {
  attempts: 3,
  delaysMs: [500, 1000],
  attemptTimeoutMs: 5000,
} as const;

/** Raised when one attempt runs longer than `attemptTimeoutMs`. Connection-class. */
export class DbAttemptTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Database attempt timed out after ${timeoutMs} ms`);
    this.name = 'DbAttemptTimeoutError';
  }
}

const MAX_CAUSE_DEPTH = 5;

function readString(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'string' ? field : undefined;
}

function readObject(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
  return (value as Record<string, unknown>)[key];
}

function adapterKind(error: unknown): string | undefined {
  // PrismaClientKnownRequestError: meta.driverAdapterError.cause.kind
  const fromMeta = readString(
    readObject(readObject(readObject(error, 'meta'), 'driverAdapterError'), 'cause'),
    'kind',
  );
  if (fromMeta) return fromMeta;
  // DriverAdapterError thrown directly: cause.kind
  return readString(readObject(error, 'cause'), 'kind');
}

/** True when `error` (or one of its causes) is a connection-class database error. */
export function isConnectionError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current !== undefined; depth += 1) {
    if (current instanceof DbAttemptTimeoutError) return true;
    const code = readString(current, 'code') ?? readString(current, 'errorCode');
    if (code && (RETRYABLE_PRISMA_CODES.has(code) || RETRYABLE_SOCKET_CODES.has(code))) {
      return true;
    }
    const kind = adapterKind(current);
    if (kind && RETRYABLE_ADAPTER_KINDS.has(kind)) return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

export interface DbAttempt {
  /** 1-based attempt number. */
  readonly number: number;
  /** Call before the first write. Errors after this are never retried. */
  markWrite(): void;
}

export interface DbRetryInfo {
  readonly attempt: number;
  readonly delayMs: number;
  readonly error: unknown;
}

export interface DbRetryOptions {
  /** Total attempts including the first (at least 1). */
  readonly attempts?: number;
  /** Wait before attempt n + 1 is `delaysMs[n - 1]` (the last entry repeats). */
  readonly delaysMs?: readonly number[];
  /**
   * Per-attempt time limit; a slower attempt fails with DbAttemptTimeoutError. The slow
   * attempt keeps running in the background, so use this only for read-only operations
   * (readiness `SELECT 1`), never for an operation that may write.
   */
  readonly attemptTimeoutMs?: number;
  /** Injectable sleep (tests). Defaults to setTimeout. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Called before each wait, for logging. */
  readonly onRetry?: (info: DbRetryInfo) => void;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number | undefined): Promise<T> {
  if (timeoutMs === undefined) return promise;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DbAttemptTimeoutError(timeoutMs)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs `operation`, retrying connection-class errors with bounded attempts, as long as
 * the failing attempt has not called `markWrite()`. Other errors, the last attempt's
 * error and errors after a write are rethrown unchanged.
 */
export async function withDbRetry<T>(
  operation: (attempt: DbAttempt) => Promise<T>,
  options: DbRetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts ?? DEFAULT_DB_RETRY.attempts));
  const delays = options.delaysMs ?? DEFAULT_DB_RETRY.delaysMs;
  const sleep = options.sleep ?? defaultSleep;

  for (let number = 1; ; number += 1) {
    let wrote = false;
    const attempt: DbAttempt = {
      number,
      markWrite: () => {
        wrote = true;
      },
    };
    try {
      return await withTimeout(operation(attempt), options.attemptTimeoutMs);
    } catch (error) {
      if (wrote || number >= attempts || !isConnectionError(error)) throw error;
      const delayMs = delays[Math.min(number - 1, delays.length - 1)] ?? 0;
      options.onRetry?.({ attempt: number, delayMs, error });
      await sleep(delayMs);
    }
  }
}
