// GeminiBudget against PostgreSQL 16 (task 3.8; design 3.7.5; Req 9.6, 38.5, 38.6, 38.19,
// 38.20, 38.24).
//
// Windows follow database time. Time is moved by writing `gemini_quota` rows whose keys are
// computed in SQL for a past minute or day (`now() - interval '1 minute'`), never by a
// mocked `now()`. Tests that count up to a cap first wait until the current database minute
// has room left, so a real minute boundary cannot fall inside the test.
import type { TestingModule } from '@nestjs/testing';
import { GeminiBudget, type GeminiAdmission } from '../../src/gemini/gemini-budget';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestingModule } from '../helpers/testing-module';

interface QuotaRow {
  readonly day_key: string;
  readonly day_count: number;
  readonly minute_key: string;
  readonly minute_count: number;
}

describeWithDatabase('GeminiBudget (task 3.8)', () => {
  const db = useTestDatabase();
  const prisma = () => db().prisma;
  const modules: TestingModule[] = [];

  /** A fresh GeminiBudget (a fresh Nest module, as after a restart) on the test database. */
  async function budget(perMinute: number, perDay: number): Promise<GeminiBudget> {
    const moduleRef = await createTestingModule({
      config: createTestConfig({
        GEMINI_MAX_PER_MINUTE: String(perMinute),
        GEMINI_MAX_PER_DAY: String(perDay),
      }),
      overrides: [{ token: PrismaService, useValue: db().prisma }],
    });
    modules.push(moduleRef);
    return moduleRef.get(GeminiBudget);
  }

  beforeEach(async () => {
    await prisma().$executeRaw`DELETE FROM gemini_quota`;
  });

  afterEach(async () => {
    for (const moduleRef of modules.splice(0)) await moduleRef.close();
  });

  /** Waits (process sleep only) until the database minute has at least 10 s left. */
  async function roomInCurrentMinute(): Promise<void> {
    const rows = await prisma().$queryRaw<{ s: number }[]>`
      SELECT extract(second FROM now())::float8 AS s`;
    const second = rows[0]!.s;
    if (second > 50) await new Promise((resolve) => setTimeout(resolve, (60.5 - second) * 1000));
  }

  /** Day and minute keys computed in SQL for `now() - offset`. */
  async function keys(offset: string): Promise<{ day: string; minute: string }> {
    const rows = await prisma().$queryRaw<{ day: string; minute: string }[]>`
      SELECT to_char((now() - ${offset}::interval) AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS day,
             to_char(date_trunc('minute', (now() - ${offset}::interval) AT TIME ZONE 'UTC'),
                     'YYYY-MM-DD"T"HH24:MI') AS minute`;
    return rows[0]!;
  }

  async function insertRow(row: QuotaRow): Promise<void> {
    await prisma().$executeRaw`
      INSERT INTO gemini_quota (day_key, day_count, minute_key, minute_count)
      VALUES (${row.day_key}, ${row.day_count}::int, ${row.minute_key}, ${row.minute_count}::int)`;
  }

  async function rows(): Promise<QuotaRow[]> {
    return prisma().$queryRaw<QuotaRow[]>`
      SELECT day_key, day_count, minute_key, minute_count FROM gemini_quota ORDER BY day_key`;
  }

  const admitted = (results: readonly GeminiAdmission[]) => results.filter((r) => r.admitted);

  it('admits up to the per-minute cap with database keys, then returns RATE_LIMIT', async () => {
    await roomInCurrentMinute();
    const b = await budget(3, 100);
    const results: GeminiAdmission[] = [];
    for (let i = 0; i < 4; i += 1) results.push(await b.tryConsume());

    const now = await keys('0 seconds');
    expect(results.slice(0, 3)).toEqual(
      [1, 2, 3].map((n) => ({
        admitted: true,
        dayKey: now.day,
        minuteKey: now.minute,
        dayCount: n,
        minuteCount: n,
      })),
    );
    expect(results[3]).toEqual({ admitted: false, reason: 'RATE_LIMIT' });
    expect(now.minute).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    // The rejected call consumed nothing.
    expect(await rows()).toEqual([
      { day_key: now.day, day_count: 3, minute_key: now.minute, minute_count: 3 },
    ]);
  });

  it('returns RATE_LIMIT at the per-day cap even in a new minute', async () => {
    await roomInCurrentMinute();
    const b = await budget(5, 10);
    const now = await keys('0 seconds');
    const past = await keys('1 minute');
    const full = { day_key: now.day, day_count: 10, minute_key: past.minute, minute_count: 0 };
    await insertRow(full);

    expect(await b.tryConsume()).toEqual({ admitted: false, reason: 'RATE_LIMIT' });
    expect(await rows()).toEqual([full]);

    // One below the cap: exactly one more call passes.
    await prisma().$executeRaw`UPDATE gemini_quota SET day_count = 9`;
    expect((await b.tryConsume()).admitted).toBe(true);
    expect(await b.tryConsume()).toEqual({ admitted: false, reason: 'RATE_LIMIT' });
    expect((await rows())[0]?.day_count).toBe(10);
  });

  it('minute rollover: a full previous minute does not block the current one', async () => {
    await roomInCurrentMinute();
    const b = await budget(2, 100);
    const now = await keys('0 seconds');
    const past = await keys('1 minute');
    await insertRow({ day_key: now.day, day_count: 7, minute_key: past.minute, minute_count: 2 });

    expect(await b.tryConsume()).toEqual({
      admitted: true,
      dayKey: now.day,
      minuteKey: now.minute,
      dayCount: 8,
      minuteCount: 1,
    });
    expect((await b.tryConsume()).admitted).toBe(true);
    expect(await b.tryConsume()).toEqual({ admitted: false, reason: 'RATE_LIMIT' });
    expect(await rows()).toEqual([
      { day_key: now.day, day_count: 9, minute_key: now.minute, minute_count: 2 },
    ]);
  });

  it('day rollover: a full previous Pacific day does not block today, and is left unchanged', async () => {
    await roomInCurrentMinute();
    const b = await budget(2, 4);
    const now = await keys('0 seconds');
    const yesterday = await keys('1 day');
    expect(yesterday.day).not.toBe(now.day);
    const old = {
      day_key: yesterday.day,
      day_count: 4,
      minute_key: yesterday.minute,
      minute_count: 2,
    };
    await insertRow(old);

    expect(await b.tryConsume()).toEqual({
      admitted: true,
      dayKey: now.day,
      minuteKey: now.minute,
      dayCount: 1,
      minuteCount: 1,
    });
    expect(await rows()).toEqual(
      [old, { day_key: now.day, day_count: 1, minute_key: now.minute, minute_count: 1 }].sort(
        (a, b2) => a.day_key.localeCompare(b2.day_key),
      ),
    );
  });

  it('concurrent calls never over-admit the per-minute cap (no row yet: racing inserts)', async () => {
    await roomInCurrentMinute();
    const b = await budget(5, 100);
    const results = await Promise.all(Array.from({ length: 20 }, () => b.tryConsume()));
    const ok = admitted(results);
    expect(ok).toHaveLength(5);
    expect(ok.map((r) => (r.admitted ? r.minuteCount : 0)).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(results.filter((r) => !r.admitted).every((r) => r.reason === 'RATE_LIMIT')).toBe(true);
    const [row] = await rows();
    expect([row?.day_count, row?.minute_count]).toEqual([5, 5]);
  });

  it('concurrent calls on two instances never over-admit the per-day cap', async () => {
    await roomInCurrentMinute();
    // 3 of 7 already used today; the per-minute cap (7) leaves more room than the day.
    const now = await keys('0 seconds');
    await insertRow({ day_key: now.day, day_count: 3, minute_key: now.minute, minute_count: 0 });
    const [a, b] = [await budget(7, 7), await budget(7, 7)];
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? a : b).tryConsume()),
    );
    expect(admitted(results)).toHaveLength(4);
    expect(await rows()).toEqual([
      { day_key: now.day, day_count: 7, minute_key: now.minute, minute_count: 4 },
    ]);
  });

  it('a restarted instance continues from the stored counts', async () => {
    await roomInCurrentMinute();
    const first = await budget(3, 100);
    expect((await first.tryConsume()).admitted).toBe(true);
    expect((await first.tryConsume()).admitted).toBe(true);
    await modules.pop()!.close();

    const restarted = await budget(3, 100);
    expect(await restarted.tryConsume()).toMatchObject({ admitted: true, minuteCount: 3 });
    expect(await restarted.tryConsume()).toEqual({ admitted: false, reason: 'RATE_LIMIT' });
  });
});
