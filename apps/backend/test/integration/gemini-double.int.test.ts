// Gemini paths through the HTTP endpoints with the scriptable gateway double, against
// PostgreSQL 16 (task 4.12; design 3.7.3 to 3.7.5, 3.7.7, 8.4; Req 9.4, 9.5, 9.6, 9.10,
// 15.5, 15.10, 32.2, 32.6, 38.5). Live Gemini is never called.
//
// Each provider behavior is checked for both the Examination (test generation) and the
// Autopsy: timeout, 429, malformed JSON, extra keys, extra items, valid output, no key,
// time budget skip, and per-minute and per-day exhaustion. Every failure answers 200 with
// the deterministic fallback and its reason category, never an HTTP error.
//
// Quota windows follow database time: exhaustion is set up by writing the `gemini_quota`
// row for the current database minute and day, never by a mocked `now()`. The time budget
// skip moves only the process clock of the in-flight request (the RunTimers port).
import { randomBytes, randomUUID } from 'node:crypto';
import {
  AutopsyView,
  ExaminationView,
  SessionView,
  TestCategory,
  type FallbackReason,
} from '@sanitarium/contracts';
import request from 'supertest';
import type { AppConfig } from '../../src/config/app-config';
import { RUN_TIMERS, SYSTEM_TIMERS, type RunTimers } from '../../src/examination/examination-run';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  FakeGeminiGateway,
  validAutopsyOutput,
  validTestsOutput,
  type FakeGeminiStep,
} from '../helpers/fake-gemini-gateway';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const PER_MINUTE = 3;
const PER_DAY = 10;

/**
 * System timers whose clock can jump once: after `jumpAfterFirstRead(ms)`, the next `now()`
 * reads the true time (the request sets its deadline) and every later read is `ms` ahead.
 * Timers themselves are the system ones, so no deadline fires early.
 */
class JumpingTimers implements RunTimers {
  private reads = 0;
  private jumpMs = 0;
  private armed = false;

  jumpAfterFirstRead(ms: number): void {
    this.armed = true;
    this.reads = 0;
    this.jumpMs = ms;
  }

  disarm(): void {
    this.armed = false;
  }

  setTimeout(callback: () => void, ms: number): unknown {
    return SYSTEM_TIMERS.setTimeout(callback, ms);
  }

  clearTimeout(handle: unknown): void {
    SYSTEM_TIMERS.clearTimeout(handle);
  }

  now(): number {
    const now = SYSTEM_TIMERS.now();
    if (!this.armed) return now;
    this.reads += 1;
    return this.reads === 1 ? now : now + this.jumpMs;
  }
}

interface QuotaRow {
  readonly day_count: number;
  readonly minute_count: number;
}

/** Ten distinct valid items (nine categories plus one more), then one item with an extra key. */
function extraItemsOutput(): { testCases: unknown[] } {
  const items = validTestsOutput().testCases;
  return {
    testCases: [
      ...items,
      { ...items[0]!, payloadJson: JSON.stringify({ probe: 'extra-key' }), expectedOutcome: 1 },
      ...[100, 101, 102].map((n) => ({ ...items[1]!, payloadJson: JSON.stringify({ probe: n }) })),
    ],
  };
}

describeWithDatabase('Gemini paths with the gateway double (task 4.12)', () => {
  const db = useTestDatabase();
  const prisma = () => db().prisma;
  const apps: TestApp[] = [];

  async function app(
    gateway: FakeGeminiGateway,
    timers?: RunTimers,
    overrides: Record<string, string> = {},
  ): Promise<TestApp> {
    const testApp = await createTestApp({
      config: createTestConfig({
        GEMINI_MAX_PER_MINUTE: String(PER_MINUTE),
        GEMINI_MAX_PER_DAY: String(PER_DAY),
        ...overrides,
      }),
      geminiGateway: gateway,
      overrides: [
        { token: PrismaService, useValue: db().prisma },
        ...(timers === undefined ? [] : [{ token: RUN_TIMERS, useValue: timers }]),
      ],
    });
    apps.push(testApp);
    return testApp;
  }

  beforeEach(async () => {
    await prisma().$executeRaw`DELETE FROM gemini_quota`;
  });

  afterEach(async () => {
    for (const testApp of apps.splice(0)) await testApp.close();
    await prisma().$executeRaw`DELETE FROM lease`;
  });

  async function quotaRows(): Promise<QuotaRow[]> {
    return prisma().$queryRaw<QuotaRow[]>`SELECT day_count, minute_count FROM gemini_quota`;
  }

  /** Waits (process sleep only) until the database minute has at least 10 s left. */
  async function roomInCurrentMinute(): Promise<void> {
    const rows = await prisma().$queryRaw<{ s: number }[]>`
      SELECT extract(second FROM now())::float8 AS s`;
    const second = rows[0]!.s;
    if (second > 50) await new Promise((resolve) => setTimeout(resolve, (60.5 - second) * 1000));
  }

  /**
   * Writes the quota row of the current database day: `minute` exhausts the current minute
   * (day count below the day cap), `day` exhausts the day (minute count from a past minute).
   */
  async function exhaust(window: 'minute' | 'day'): Promise<void> {
    await prisma().$executeRaw`DELETE FROM gemini_quota`;
    const dayCount = window === 'minute' ? PER_MINUTE : PER_DAY;
    const minuteCount = window === 'minute' ? PER_MINUTE : 0;
    const offset = window === 'minute' ? '0 seconds' : '2 minutes';
    await prisma().$executeRaw`
      INSERT INTO gemini_quota (day_key, day_count, minute_key, minute_count)
      VALUES (
        to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD'),
        ${dayCount}::int,
        to_char(date_trunc('minute', (now() - ${offset}::interval) AT TIME ZONE 'UTC'),
                'YYYY-MM-DD"T"HH24:MI'),
        ${minuteCount}::int)`;
  }

  async function ledgerPatient(testApp: TestApp): Promise<{ token: string; patientId: string }> {
    const token = randomBytes(32).toString('base64url');
    const res = await request(testApp.server).post('/sessions').set(HEADER, token).send({});
    expect(res.status).toBe(201);
    const patientId = SessionView.parse(res.body).patients.find(
      (p) => p.seedKey === 'LEDGER_TRANSFER',
    )!.id;
    return { token, patientId };
  }

  async function examine(testApp: TestApp, token: string, patientId: string) {
    const res = await request(testApp.server)
      .post('/examinations')
      .set(HEADER, token)
      .send({ patientId, clientRequestId: randomUUID() });
    expect(res.status).toBe(200);
    const view = ExaminationView.parse(res.body);
    expect(view.status).toBe('COMPLETED');
    return view;
  }

  async function autopsy(testApp: TestApp, token: string, findingId: string) {
    const res = await request(testApp.server)
      .post(`/findings/${findingId}/autopsy`)
      .set(HEADER, token)
      .send({});
    expect(res.status).toBe(200);
    return AutopsyView.parse(res.body);
  }

  /**
   * A Ledger primary finding from a rule-based Examination (its generation call gets a
   * provider error), with the quota row cleared afterwards so only the Autopsy counts.
   */
  async function ledgerFinding(testApp: TestApp, gateway: FakeGeminiGateway) {
    const { token, patientId } = await ledgerPatient(testApp);
    if (gateway.configured) gateway.enqueue({ kind: 'provider_error' });
    const exam = await examine(testApp, token, patientId);
    const primary = exam.findings.find((f) => f.isPrimary)!;
    expect(primary.failureClass).toBe('UNEXPECTED_CRASH');
    await prisma().$executeRaw`DELETE FROM gemini_quota`;
    return { token, finding: primary, callsBefore: gateway.calls.length };
  }

  /** Fallback Examination: 200, the nine rule-based tests and the reason category. */
  function expectFallbackExam(view: ExaminationView, reason: FallbackReason) {
    expect(view.generation).toMatchObject({
      source: 'DETERMINISTIC_FALLBACK',
      fallbackReason: reason,
    });
    expect(view.testCases.map((t) => t.source)).toEqual(Array(9).fill('DETERMINISTIC_FALLBACK'));
    expect(view.testCases.map((t) => t.category)).toEqual([...TestCategory.options]);
    expect([view.plannedCount, view.executedCount, view.notExecutedCount]).toEqual([9, 9, 0]);
    // The rule-based set still records the Ledger primary crash.
    expect(view.findings.filter((f) => f.isPrimary).map((f) => f.failureClass)).toEqual([
      'UNEXPECTED_CRASH',
    ]);
  }

  describe('Examination', () => {
    it.each<[string, FakeGeminiStep, FallbackReason]>([
      ['timeout', { kind: 'timeout' }, 'TIMEOUT'],
      ['429', { kind: 'rate_limit' }, 'RATE_LIMIT'],
      ['malformed JSON', { kind: 'malformed_json' }, 'INVALID_OUTPUT'],
      ['extra keys on every item', { kind: 'extra_keys' }, 'INVALID_OUTPUT'],
    ])(
      '%s: 200 with the rule-based set, one call, its quota count kept',
      async (_, step, reason) => {
        const gateway = new FakeGeminiGateway([step]);
        const testApp = await app(gateway);
        const { token, patientId } = await ledgerPatient(testApp);
        const view = await examine(testApp, token, patientId);

        expectFallbackExam(view, reason);
        expect(gateway.calls.map((c) => c.method)).toEqual(['generateTests']);
        // Consumed before the call and never refunded, also on failure (Req 38.5).
        expect(await quotaRows()).toEqual([{ day_count: 1, minute_count: 1 }]);
        if (step.kind === 'extra_keys') {
          expect(view.generation?.discards).toEqual(
            Array.from({ length: 9 }, (_v, ordinal) => ({ ordinal, reason: 'unknown_property' })),
          );
        } else {
          expect(view.generation?.discards).toEqual([]);
        }
      },
    );

    it('extra items: the bad item and the items over the cap are discarded, ten AI tests kept', async () => {
      const gateway = new FakeGeminiGateway([{ kind: 'valid', value: extraItemsOutput() }]);
      const testApp = await app(gateway);
      const { token, patientId } = await ledgerPatient(testApp);
      const view = await examine(testApp, token, patientId);

      expect(view.generation).toEqual({
        source: 'AI_GENERATED',
        discards: [
          { ordinal: 9, reason: 'unknown_property' },
          { ordinal: 11, reason: 'over_cap' },
          { ordinal: 12, reason: 'over_cap' },
        ],
      });
      expect(view.testCases).toHaveLength(10);
      expect(view.testCases.every((t) => t.source === 'AI_GENERATED')).toBe(true);
      expect(view.testCases.map((t) => t.payload)).not.toContainEqual({ probe: 'extra-key' });
      expect([view.plannedCount, view.executedCount]).toEqual([10, 10]);
    });

    it('valid output: AI_GENERATED tests with expectations from the Outcome_Rules', async () => {
      const gateway = new FakeGeminiGateway([{ kind: 'valid' }]);
      const testApp = await app(gateway);
      const { token, patientId } = await ledgerPatient(testApp);
      const view = await examine(testApp, token, patientId);

      expect(view.generation).toEqual({ source: 'AI_GENERATED', discards: [] });
      expect(view.testCases.map((t) => [t.source, t.category, t.payload])).toEqual(
        TestCategory.options.map((category, i) => ['AI_GENERATED', category, { probe: i }]),
      );
      expect([view.plannedCount, view.executedCount, view.notExecutedCount]).toEqual([9, 9, 0]);
      expect(gateway.calls.map((c) => c.method)).toEqual(['generateTests']);
      expect(await quotaRows()).toEqual([{ day_count: 1, minute_count: 1 }]);
    });

    it('no key: NOT_CONFIGURED, no call and no quota consumed', async () => {
      const gateway = new FakeGeminiGateway([], { kind: 'valid' }, false);
      const testApp = await app(gateway);
      const { token, patientId } = await ledgerPatient(testApp);
      const view = await examine(testApp, token, patientId);

      expectFallbackExam(view, 'NOT_CONFIGURED');
      expect(gateway.calls).toEqual([]);
      expect(await quotaRows()).toEqual([]);
    });

    it('time budget: below GEMINI_TIMEOUT_MS + EXEC_RESERVE_MS left, no call and no quota', async () => {
      const gateway = new FakeGeminiGateway([], { kind: 'valid' });
      const timers = new JumpingTimers();
      const testApp = await app(gateway, timers);
      const config: AppConfig = testApp.config;
      const { token, patientId } = await ledgerPatient(testApp);
      // 1 ms less than the threshold is left when generation is due.
      timers.jumpAfterFirstRead(
        config.EXAM_MAX_MS - (config.GEMINI_TIMEOUT_MS + config.EXEC_RESERVE_MS) + 1,
      );
      const view = await examine(testApp, token, patientId);
      timers.disarm();

      expectFallbackExam(view, 'TIME_BUDGET');
      expect(gateway.calls).toEqual([]);
      expect(await quotaRows()).toEqual([]);
    });

    it.each<['minute' | 'day']>([['minute'], ['day']])(
      'per-%s exhaustion: RATE_LIMIT, no call, the row unchanged',
      async (window) => {
        await roomInCurrentMinute();
        const gateway = new FakeGeminiGateway([], { kind: 'valid' });
        const testApp = await app(gateway);
        const { token, patientId } = await ledgerPatient(testApp);
        await exhaust(window);
        const before = await quotaRows();
        const view = await examine(testApp, token, patientId);

        expectFallbackExam(view, 'RATE_LIMIT');
        expect(gateway.calls).toEqual([]);
        expect(await quotaRows()).toEqual(before);
      },
    );
  });

  describe('Autopsy', () => {
    /** The rule-based report of the Ledger primary finding with the given reason. */
    function expectFallbackReport(view: AutopsyView, reason: FallbackReason) {
      expect(view.report).toMatchObject({
        source: 'DETERMINISTIC_FALLBACK',
        fallbackReason: reason,
        codeExample: { isExactPatch: true },
      });
      expect(view.report.forensicCommentary).toContain('Unhandled server error observed');
    }

    it.each<[string, FakeGeminiStep, FallbackReason]>([
      ['timeout', { kind: 'timeout' }, 'TIMEOUT'],
      ['429', { kind: 'rate_limit' }, 'RATE_LIMIT'],
      ['malformed JSON', { kind: 'malformed_json' }, 'INVALID_OUTPUT'],
      ['extra keys', { kind: 'extra_keys' }, 'INVALID_OUTPUT'],
      [
        'extra items (seven evidence lines, the schema allows six)',
        {
          kind: 'valid',
          value: {
            ...validAutopsyOutput(),
            evidence: Array.from({ length: 7 }, (_, i) => `e${i}`),
          },
        },
        'INVALID_OUTPUT',
      ],
    ])(
      '%s: 200 with the rule-based report, one call, its quota count kept',
      async (_, step, reason) => {
        const gateway = new FakeGeminiGateway([], { kind: 'valid' });
        const testApp = await app(gateway);
        const { token, finding, callsBefore } = await ledgerFinding(testApp, gateway);
        gateway.enqueue(step);
        const view = await autopsy(testApp, token, finding.id);

        expectFallbackReport(view, reason);
        expect(gateway.calls.slice(callsBefore).map((c) => c.method)).toEqual(['generateAutopsy']);
        expect(await quotaRows()).toEqual([{ day_count: 1, minute_count: 1 }]);
        const row = await prisma().autopsyReport.findFirst({ where: { findingId: finding.id } });
        expect([row?.source, row?.fallbackReason]).toEqual(['DETERMINISTIC_FALLBACK', reason]);
      },
    );

    it('valid output: AI_GENERATED prose over the recorded severity, evidence and code', async () => {
      const gateway = new FakeGeminiGateway([], { kind: 'valid' });
      const testApp = await app(gateway);
      const { token, finding, callsBefore } = await ledgerFinding(testApp, gateway);
      const view = await autopsy(testApp, token, finding.id);

      const ai = validAutopsyOutput();
      expect(view.report).toMatchObject({
        source: 'AI_GENERATED',
        fallbackReason: null,
        interpretation: ai.interpretation,
        // Severity and confidence stay the Classifier rule's, whatever the model says.
        severity: finding.severity,
        confidence: finding.confidence,
        codeExample: { isExactPatch: true },
      });
      expect(view.report.evidence).not.toEqual(ai.evidence);
      expect(gateway.calls.slice(callsBefore).map((c) => c.method)).toEqual(['generateAutopsy']);
      expect(await quotaRows()).toEqual([{ day_count: 1, minute_count: 1 }]);
    });

    it('no key: NOT_CONFIGURED, no call and no quota consumed', async () => {
      const gateway = new FakeGeminiGateway([], { kind: 'valid' }, false);
      const testApp = await app(gateway);
      const { token, finding } = await ledgerFinding(testApp, gateway);
      const view = await autopsy(testApp, token, finding.id);

      expectFallbackReport(view, 'NOT_CONFIGURED');
      expect(gateway.calls).toEqual([]);
      expect(await quotaRows()).toEqual([]);
    });

    it('time budget: below GEMINI_TIMEOUT_MS left of AUTOPSY_MAX_MS, no call and no quota', async () => {
      const gateway = new FakeGeminiGateway([], { kind: 'valid' });
      const timers = new JumpingTimers();
      const testApp = await app(gateway, timers);
      const config: AppConfig = testApp.config;
      const { token, finding, callsBefore } = await ledgerFinding(testApp, gateway);
      timers.jumpAfterFirstRead(config.AUTOPSY_MAX_MS - config.GEMINI_TIMEOUT_MS + 1);
      const view = await autopsy(testApp, token, finding.id);
      timers.disarm();

      expectFallbackReport(view, 'TIME_BUDGET');
      expect(gateway.calls.length).toBe(callsBefore);
      expect(await quotaRows()).toEqual([]);
    });

    it.each<['minute' | 'day']>([['minute'], ['day']])(
      'per-%s exhaustion: RATE_LIMIT, no call, the row unchanged',
      async (window) => {
        await roomInCurrentMinute();
        const gateway = new FakeGeminiGateway([], { kind: 'valid' });
        const testApp = await app(gateway);
        const { token, finding, callsBefore } = await ledgerFinding(testApp, gateway);
        await exhaust(window);
        const before = await quotaRows();
        const view = await autopsy(testApp, token, finding.id);

        expectFallbackReport(view, 'RATE_LIMIT');
        expect(gateway.calls.length).toBe(callsBefore);
        expect(await quotaRows()).toEqual(before);
      },
    );
  });
});
