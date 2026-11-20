// Unit tests for the database-free parts of GeminiBudget (design 3.7.5). The upsert itself
// is tested against PostgreSQL 16 in test/integration/gemini-budget.int.test.ts.
import type { Logger } from 'pino';
import { loadConfig } from '../config/app-config';
import { MINIMAL_TEST_ENV } from '../config/test-env.fixture';
import type { PrismaService } from '../prisma/prisma.service';
import { admissionFromRows, GEMINI_RATE_LIMITED, GeminiBudget } from './gemini-budget';

const config = loadConfig({
  ...MINIMAL_TEST_ENV,
  GEMINI_MAX_PER_MINUTE: '3',
  GEMINI_MAX_PER_DAY: '7',
}).config;

function silentLogger(messages: string[]): Logger {
  return {
    info: (_fields: unknown, message: string) => messages.push(message),
  } as unknown as Logger;
}

describe('admissionFromRows', () => {
  it('zero rows means RATE_LIMIT', () => {
    expect(admissionFromRows([])).toEqual({ admitted: false, reason: 'RATE_LIMIT' });
    expect(admissionFromRows([])).toBe(GEMINI_RATE_LIMITED);
  });

  it('a returned row means admitted with its counts and keys', () => {
    expect(
      admissionFromRows([
        { day_key: '2026-11-21', minute_key: '2026-11-22T03:04', day_count: 4, minute_count: 2 },
      ]),
    ).toEqual({
      admitted: true,
      dayKey: '2026-11-21',
      minuteKey: '2026-11-22T03:04',
      dayCount: 4,
      minuteCount: 2,
    });
  });
});

describe('GeminiBudget.tryConsume', () => {
  it('returns RATE_LIMIT as a value (no throw) when the upsert returns no row', async () => {
    const messages: string[] = [];
    const prisma = { $queryRaw: () => Promise.resolve([]) } as unknown as PrismaService;
    const budget = new GeminiBudget(prisma, config, silentLogger(messages));
    await expect(budget.tryConsume()).resolves.toEqual({ admitted: false, reason: 'RATE_LIMIT' });
    expect(messages).toEqual(['limiter.reject gemini']);
  });

  it('passes the configured caps to the statement', async () => {
    let values: unknown[] = [];
    const prisma = {
      $queryRaw: (_strings: TemplateStringsArray, ...args: unknown[]) => {
        values = args;
        return Promise.resolve([]);
      },
    } as unknown as PrismaService;
    const budget = new GeminiBudget(prisma, config, silentLogger([]));
    await budget.tryConsume();
    expect([budget.perMinute, budget.perDay]).toEqual([3, 7]);
    expect(values).toEqual(['America/Los_Angeles', 7, 3]);
  });
});
