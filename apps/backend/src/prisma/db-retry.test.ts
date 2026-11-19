import {
  DbAttemptTimeoutError,
  DEFAULT_DB_RETRY,
  isConnectionError,
  withDbRetry,
} from './db-retry';

function prismaError(code: string): Error {
  return Object.assign(new Error(`prisma ${code}`), { code });
}

/** The shape observed from @prisma/adapter-pg 7.10.1 when the port is closed. */
function adapterError(kind: string): Error {
  return Object.assign(new Error('raw query failed'), {
    code: 'P2010',
    meta: { driverAdapterError: { name: 'DriverAdapterError', cause: { kind } } },
  });
}

function socketError(code: string): Error {
  return Object.assign(new Error(`connect ${code}`), { code });
}

describe('isConnectionError', () => {
  it.each([
    ['P1001', prismaError('P1001')],
    ['P1002', prismaError('P1002')],
    ['P2024', prismaError('P2024')],
    ['init error P1001', Object.assign(new Error('init'), { errorCode: 'P1001' })],
    ['adapter DatabaseNotReachable', adapterError('DatabaseNotReachable')],
    ['adapter SocketTimeout', adapterError('SocketTimeout')],
    ['ECONNREFUSED', socketError('ECONNREFUSED')],
    ['ETIMEDOUT in a cause', new Error('wrapped', { cause: socketError('ETIMEDOUT') })],
    ['attempt timeout', new DbAttemptTimeoutError(5000)],
  ])('treats %s as connection-class', (_label, error) => {
    expect(isConnectionError(error)).toBe(true);
  });

  it.each([
    ['unique violation P2002', prismaError('P2002')],
    ['record not found P2025', prismaError('P2025')],
    ['adapter UniqueConstraintViolation', adapterError('UniqueConstraintViolation')],
    ['adapter AuthenticationFailed', adapterError('AuthenticationFailed')],
    ['plain Error', new Error('boom')],
    ['non-error value', 'P1001'],
    ['undefined', undefined],
  ])('does not retry %s', (_label, error) => {
    expect(isConnectionError(error)).toBe(false);
  });
});

describe('withDbRetry', () => {
  const noSleep = jest.fn<Promise<void>, [number]>(() => Promise.resolve());

  beforeEach(() => noSleep.mockClear());

  it('retries connection-class errors with the default bounded schedule, then rethrows', async () => {
    const error = prismaError('P1001');
    const operation = jest.fn(async () => {
      throw error;
    });

    await expect(withDbRetry(operation, { sleep: noSleep })).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(DEFAULT_DB_RETRY.attempts);
    expect(noSleep.mock.calls.map(([ms]) => ms)).toEqual([500, 1000, 2000]);
  });

  it('returns the result once an attempt succeeds', async () => {
    let calls = 0;
    const result = await withDbRetry(
      async (attempt) => {
        calls += 1;
        if (attempt.number < 3) throw adapterError('DatabaseNotReachable');
        return 'ok';
      },
      { sleep: noSleep },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('never retries a non-connection error', async () => {
    const error = prismaError('P2002');
    const operation = jest.fn(async () => {
      throw error;
    });
    await expect(withDbRetry(operation, { sleep: noSleep })).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(noSleep).not.toHaveBeenCalled();
  });

  it('never retries after the operation has written', async () => {
    const error = prismaError('P1001');
    const operation = jest.fn(async (attempt: { markWrite(): void }) => {
      attempt.markWrite();
      throw error;
    });
    await expect(withDbRetry(operation, { sleep: noSleep })).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('honors a custom attempt count and repeats the last delay', async () => {
    const operation = jest.fn(async () => {
      throw prismaError('P2024');
    });
    await expect(
      withDbRetry(operation, { attempts: 4, delaysMs: [100], sleep: noSleep }),
    ).rejects.toThrow();
    expect(operation).toHaveBeenCalledTimes(4);
    expect(noSleep.mock.calls.map(([ms]) => ms)).toEqual([100, 100, 100]);
  });

  it('fails a slow attempt with DbAttemptTimeoutError and retries it', async () => {
    let calls = 0;
    const result = await withDbRetry(
      async () => {
        calls += 1;
        if (calls === 1) return new Promise<string>(() => undefined);
        return 'second';
      },
      { attempts: 2, attemptTimeoutMs: 20, delaysMs: [0], sleep: noSleep },
    );
    expect(result).toBe('second');
    expect(calls).toBe(2);
  });

  it('rethrows DbAttemptTimeoutError when every attempt is too slow', async () => {
    await expect(
      withDbRetry(() => new Promise<never>(() => undefined), {
        attempts: 2,
        attemptTimeoutMs: 10,
        sleep: noSleep,
      }),
    ).rejects.toBeInstanceOf(DbAttemptTimeoutError);
  });
});
