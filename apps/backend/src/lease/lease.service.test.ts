// Unit tests for the database-free parts of LeaseService (design 3.13). The SQL is tested
// against PostgreSQL 16 in test/integration/lease.int.test.ts.
import type { Logger } from 'pino';
import { type AppConfig, loadConfig } from '../config/app-config';
import { MINIMAL_TEST_ENV } from '../config/test-env.fixture';
import type { PrismaService } from '../prisma/prisma.service';
import {
  LeaseService,
  OWNER_TOKEN_BYTES,
  leaseLimit,
  leaseLockKey,
  newOwnerToken,
} from './lease.service';

function createTestConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({ ...MINIMAL_TEST_ENV, ...overrides }).config;
}

interface LoggedCall {
  readonly level: 'info' | 'warn';
  readonly fields: unknown;
  readonly message: string;
}

function recordingLogger(calls: LoggedCall[]): Logger {
  return {
    info: (fields: unknown, message: string) => calls.push({ level: 'info', fields, message }),
    warn: (fields: unknown, message: string) => calls.push({ level: 'warn', fields, message }),
  } as unknown as Logger;
}

describe('newOwnerToken', () => {
  it('has 128 random bits as 32 lowercase hex characters', () => {
    expect(OWNER_TOKEN_BYTES * 8).toBeGreaterThanOrEqual(128);
    const token = newOwnerToken();
    expect(token).toMatch(/^[0-9a-f]{32}$/);
  });

  it('differs between calls', () => {
    const tokens = new Set(Array.from({ length: 1000 }, () => newOwnerToken()));
    expect(tokens.size).toBe(1000);
  });
});

describe('leaseLimit and leaseLockKey', () => {
  const config = createTestConfig({ MAX_CONCURRENT_EXAMINATIONS: '3', MAX_ACTIVE_JOBS: '5' });

  it('reads the configured limit of each kind', () => {
    expect(leaseLimit(config, 'EXAMINATION')).toBe(3);
    expect(leaseLimit(config, 'JOB')).toBe(5);
  });

  it('uses one lock key per kind', () => {
    expect(leaseLockKey('EXAMINATION')).toBe('lease:EXAMINATION');
    expect(leaseLockKey('JOB')).toBe('lease:JOB');
  });
});

describe('LeaseService startup reclaim', () => {
  it('returns at once and logs a failure without its message', async () => {
    const calls: LoggedCall[] = [];
    const failing = {
      $executeRaw: () => Promise.reject(new Error('connect ECONNREFUSED secret-host')),
    } as unknown as PrismaService;
    const service = new LeaseService(failing, createTestConfig(), recordingLogger(calls));

    expect(service.onApplicationBootstrap()).toBeUndefined();
    await expect(service.startupReclaim).resolves.toBeUndefined();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.level).toBe('warn');
    expect(JSON.stringify(calls[0])).not.toContain('secret-host');
  });

  it('logs the count when expired leases were reclaimed', async () => {
    const calls: LoggedCall[] = [];
    const prisma = { $executeRaw: () => Promise.resolve(2) } as unknown as PrismaService;
    const service = new LeaseService(prisma, createTestConfig(), recordingLogger(calls));

    service.onApplicationBootstrap();
    await service.startupReclaim;

    expect(calls).toEqual([
      { level: 'info', fields: { reclaimed: 2 }, message: 'expired leases reclaimed at startup' },
    ]);
  });
});
