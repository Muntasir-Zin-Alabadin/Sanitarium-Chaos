// Property 31 against PostgreSQL 16 (task 3.5; design 3.11, 3.13; Req 7.1, 7.3, 7.7, 7.11,
// 11.9, 38.12, 38.18).
//
// Each run is one generated schedule for one Examination: slow steps (the baseline, test
// generation or any of the nine adversarial cases parked while the manual clock moves),
// executor and generator faults (thrown errors), renewal failures (zero rows, an error or a
// hang past the renewal timeout) and a baseline mismatch. Process timers run on a manual
// clock injected through RUN_TIMERS; leases and their expiry stay in the database (testing
// steering). The gates wrap DemoLabExecutor.execute and TestGenerator.generate and call
// through to the originals; LeaseService.renew is wrapped the same way.
//
// The oracle (`expectedOutcome`) replays the schedule on a timeline of its own: the
// EXAM_MAX_MS deadline from the start, the JOB_MAX_MS deadline from the end of generation,
// and the failing renewal tick. It never reads the orchestrator's state.
import { randomBytes, randomUUID } from 'node:crypto';
import { ExaminationView, SessionView, type ExaminationStatus } from '@sanitarium/contracts';
import fc from 'fast-check';
import request from 'supertest';
import { DemoLabExecutor } from '../../src/demo-lab/demo-lab.executor';
import { RUN_TIMERS, type RunTimers } from '../../src/examination/examination-run';
import { ManualTimers } from '../../src/examination/manual-timers.fixture';
import { OrphanInterruptionService } from '../../src/examination/orphan-interruption.service';
import { TestGenerator } from '../../src/generation/test-generator';
import { LeaseService, type LeaseHandle } from '../../src/lease/lease.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestConfig } from '../helpers/test-config';
import { describeWithDatabase, useTestDatabase } from '../helpers/test-database';
import { createTestApp, type TestApp } from '../helpers/testing-module';

const HEADER = 'X-Session-Token';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const EXAM_MAX_MS = 90_000;
const JOB_MAX_MS = 60_000;
const RENEW_INTERVAL_MS = 25_000;
const RENEW_TIMEOUT_MS = 9_000;

/**
 * Ticks at 25 s steps, renewal timeouts 9 s after a tick, the Examination deadline at 90 s.
 * Slow-step delays are `k * 1000 + 1` ms, so the job deadline (end of generation + 60 s)
 * never ties with a tick, a renewal timeout or the Examination deadline.
 */
const PIPELINE_ENV = {
  EXAM_MAX_MS: String(EXAM_MAX_MS),
  JOB_MAX_MS: String(JOB_MAX_MS),
  LEASE_RENEW_INTERVAL_MS: String(RENEW_INTERVAL_MS),
  LEASE_RENEW_TIMEOUT_MS: String(RENEW_TIMEOUT_MS),
} as const;

/** Step 0 is the baseline, step 1 test generation, steps 2 to 10 the nine adversarial cases. */
const STEP_COUNT = 11;
const BASELINE_STEP = 0;
const GENERATE_STEP = 1;
const FALLBACK_CASES = 9;

type RenewalFault = 'zero_rows' | 'error' | 'hang';

interface Scenario {
  readonly patient: number;
  readonly baselineMismatch: boolean;
  /** Fake-clock time spent parked at each step (null: not parked). */
  readonly delays: readonly (number | null)[];
  /** The step whose executor or generator call throws. */
  readonly fault: number | null;
  /** The first renewal tick that fails, and how. */
  readonly renewal: { readonly tick: number; readonly kind: RenewalFault } | null;
}

interface Expected {
  readonly status: Exclude<ExaminationStatus, 'RUNNING'>;
  readonly abortReason: string | null;
  readonly baseline: boolean;
  readonly planned: number;
  readonly executed: number;
  /** Fake-clock time when the run ended. */
  readonly clock: number;
}

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  patient: fc.integer({ min: 0, max: 2 }),
  baselineMismatch: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
  delays: fc.array(
    fc.option(
      fc.integer({ min: 0, max: 45 }).map((k) => k * 1000 + 1),
      { nil: null, freq: 4 },
    ),
    { minLength: STEP_COUNT, maxLength: STEP_COUNT },
  ),
  fault: fc.option(fc.integer({ min: 0, max: STEP_COUNT - 1 }), { nil: null, freq: 2 }),
  renewal: fc.option(
    fc.record({
      tick: fc.integer({ min: 1, max: 3 }),
      kind: fc.constantFrom<RenewalFault>('zero_rows', 'error', 'hang'),
    }),
    { nil: null, freq: 2 },
  ),
});

/** Independent oracle: replays the schedule on its own timeline. */
function expectedOutcome(s: Scenario): Expected {
  const renewalAbortAt =
    s.renewal === null
      ? Infinity
      : s.renewal.tick * RENEW_INTERVAL_MS + (s.renewal.kind === 'hang' ? RENEW_TIMEOUT_MS : 0);
  let clock = 0;
  let jobDeadlineAt = Infinity;
  let baseline = false;
  let planned = 0;
  let executed = 0;
  const stop = (
    status: Expected['status'],
    abortReason: string | null,
    at: number = clock,
  ): Expected => ({ status, abortReason, baseline, planned, executed, clock: at });

  for (let step = 0; step < STEP_COUNT; step += 1) {
    const delay = s.delays[step] ?? null;
    if (delay !== null) {
      const events: [number, Expected['status'], string][] = [
        [EXAM_MAX_MS, 'ABORTED_TIMEOUT', 'time_limit'],
        [jobDeadlineAt, 'ABORTED_TIMEOUT', 'job_time_limit'],
        [renewalAbortAt, 'INTERRUPTED', 'lease_lost'],
      ];
      const first = events.reduce((a, b) => (b[0] < a[0] ? b : a));
      if (clock + delay >= first[0]) return stop(first[1], first[2], first[0]);
      clock += delay;
    }
    if (s.fault === step) return stop('INTERRUPTED', 'internal_error');
    if (step === BASELINE_STEP) {
      baseline = true;
      if (s.baselineMismatch) return stop('BASELINE_FAILED', null);
    } else if (step === GENERATE_STEP) {
      planned = FALLBACK_CASES;
      jobDeadlineAt = clock + JOB_MAX_MS;
    } else {
      executed += 1;
    }
  }
  return stop('COMPLETED', null);
}

interface Park {
  readonly delay: number;
  open(): void;
}

/** Per-run state shared by the wrappers and the driver. */
class RunControl {
  readonly timers = new ManualTimers();
  signal: AbortSignal | undefined;
  readonly kinds: string[] = [];
  adversarialCalls = 0;
  private readonly queue: Park[] = [];
  private readonly parked: Park[] = [];
  private waiter: ((park: Park) => void) | undefined;

  constructor(readonly scenario: Scenario) {}

  /** Parks the call at `step` until the driver opens it (no-op for an unparked step). */
  async hold(step: number): Promise<void> {
    const delay = this.scenario.delays[step] ?? null;
    if (delay === null) return;
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    const park: Park = { delay, open };
    this.parked.push(park);
    const waiter = this.waiter;
    this.waiter = undefined;
    if (waiter === undefined) this.queue.push(park);
    else waiter(park);
    await opened;
  }

  nextPark(): Promise<Park> {
    const ready = this.queue.shift();
    if (ready !== undefined) return Promise.resolve(ready);
    return new Promise<Park>((resolve) => (this.waiter = resolve));
  }

  /** Lets every abandoned call continue (they end on the aborted signal). */
  openAll(): void {
    for (const park of this.parked) park.open();
  }
}

describeWithDatabase('Property 31 (Examination pipeline invariants)', () => {
  const db = useTestDatabase();
  const prisma = (): PrismaService => db().prisma as unknown as PrismaService;

  // Feature: sanitarium-chaos, Property 31: The Examination pipeline keeps its invariants under faults and slow clocks
  // **Validates: Requirements 7.1, 7.3, 7.7, 7.11, 11.9, 38.12, 38.18**
  it('ends every run in the terminal status the schedule implies, with exact counts, kept results and no leftovers', async () => {
    let ctl: RunControl | undefined;
    const current = (): RunControl => {
      if (ctl === undefined) throw new Error('no run in progress');
      return ctl;
    };
    // Every run gets a fresh manual clock behind one injected RunTimers.
    const timers: RunTimers = {
      setTimeout: (callback, ms) => current().timers.setTimeout(callback, ms),
      clearTimeout: (handle) => current().timers.clearTimeout(handle),
      now: () => current().timers.now(),
    };
    const testApp: TestApp = await createTestApp({
      config: createTestConfig(PIPELINE_ENV),
      overrides: [
        { token: PrismaService, useValue: db().prisma },
        { token: RUN_TIMERS, useValue: timers },
      ],
    });
    await testApp.app.get(OrphanInterruptionService).startupInterruption;

    const executor = testApp.app.get(DemoLabExecutor);
    const execute = executor.execute.bind(executor);
    jest.spyOn(executor, 'execute').mockImplementation(async (req, context) => {
      const c = current();
      c.signal ??= context.signal;
      c.kinds.push(req.kind);
      const step = req.kind === 'BASELINE' ? BASELINE_STEP : GENERATE_STEP + ++c.adversarialCalls;
      await c.hold(step);
      if (context.signal.aborted) throw context.signal.reason as Error;
      if (c.scenario.fault === step) throw new Error('injected executor fault');
      return execute(req, context);
    });

    const generator = testApp.app.get(TestGenerator);
    const generate = generator.generate.bind(generator);
    jest.spyOn(generator, 'generate').mockImplementation(async (input) => {
      const c = current();
      await c.hold(GENERATE_STEP);
      if (c.scenario.fault === GENERATE_STEP) throw new Error('injected generator fault');
      return generate(input);
    });

    const leases = testApp.app.get(LeaseService);
    const renew = leases.renew.bind(leases);
    let renewalsInFlight = 0;
    jest.spyOn(leases, 'renew').mockImplementation(async (handle: LeaseHandle) => {
      const c = current();
      const fault = c.scenario.renewal;
      const tick = Math.round(c.timers.time / RENEW_INTERVAL_MS);
      if (fault !== null && tick >= fault.tick) {
        if (fault.kind === 'zero_rows') return null;
        if (fault.kind === 'error') throw new Error('injected renewal failure');
        return new Promise<LeaseHandle | null>(() => undefined); // hangs past the timeout
      }
      renewalsInFlight += 1;
      try {
        return await renew(handle);
      } finally {
        renewalsInFlight -= 1;
      }
    });

    /** Waits until real renewals have returned and the run has reacted to them. */
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 1000 && renewalsInFlight > 0; i += 1) await sleep(2);
      await sleep(2);
    };

    /** Advances the manual clock timer by timer; stops as soon as the run is aborted. */
    const advanceThrough = async (c: RunControl, ms: number): Promise<void> => {
      let left = ms;
      while (c.signal?.aborted !== true) {
        const next = c.timers.delays[0];
        if (next === undefined || next > left) {
          c.timers.advance(left);
          return;
        }
        c.timers.advance(next);
        left -= next;
        await settle();
      }
    };

    const post = (token: string, patientId: string, clientRequestId: string) =>
      request(testApp.server)
        .post('/examinations')
        .set(HEADER, token)
        .send({ patientId, clientRequestId });

    try {
      await fc.assert(
        fc.asyncProperty(scenarioArb, async (scenario) => {
          await prisma().$executeRaw`DELETE FROM lease`;
          const expected = expectedOutcome(scenario);
          const c = new RunControl(scenario);
          ctl = c;

          const token = randomBytes(32).toString('base64url');
          const created = await request(testApp.server)
            .post('/sessions')
            .set(HEADER, token)
            .send({});
          expect(created.status).toBe(201);
          const session = SessionView.parse(created.body);
          const patientId = session.patients[scenario.patient]!.id;
          if (scenario.baselineMismatch) {
            const stored = await prisma().patient.findUniqueOrThrow({ where: { id: patientId } });
            const expectedBaseline = stored.expectedBaseline as { status: number };
            await prisma().patient.update({
              where: { id: patientId },
              data: {
                expectedBaseline: {
                  ...expectedBaseline,
                  status: expectedBaseline.status === 200 ? 201 : 200,
                },
              },
            });
          }

          const clientRequestId = randomUUID();
          const response = post(token, patientId, clientRequestId).then((res) => res);
          const finished = response.then(() => null);
          let duplicateId: string | undefined;
          try {
            for (;;) {
              const park = await Promise.race([finished, c.nextPark()]);
              if (park === null) break;
              if (duplicateId === undefined) {
                // A repeat while RUNNING returns the same Examination with 202 (Req 7.13).
                const dup = await post(token, patientId, clientRequestId);
                expect(dup.status).toBe(202);
                const dupView = ExaminationView.parse(dup.body);
                expect(dupView.status).toBe('RUNNING');
                duplicateId = dupView.id;
              }
              await advanceThrough(c, park.delay);
              if (c.signal?.aborted !== true) park.open();
            }
          } finally {
            c.openAll();
          }
          const res = await response;

          expect(res.status).toBe(200);
          const view = ExaminationView.parse(res.body);
          if (duplicateId !== undefined) expect(duplicateId).toBe(view.id);

          // Exactly one terminal status, consistent with the injected event.
          expect([view.status, view.abortReason ?? null]).toEqual([
            expected.status,
            expected.abortReason,
          ]);
          // Bounded run: the clock never passed EXAM_MAX_MS, and it stopped where the
          // oracle's event (or the last slow step) put it.
          expect(c.timers.time).toBe(expected.clock);
          expect(c.timers.time).toBeLessThanOrEqual(EXAM_MAX_MS);

          // Counts: executed + not executed = planned.
          expect([view.plannedCount, view.executedCount, view.notExecutedCount]).toEqual([
            expected.planned,
            expected.executed,
            expected.planned - expected.executed,
          ]);
          expect(view.testCases).toHaveLength(expected.planned);
          expect(view.baseline !== undefined).toBe(expected.baseline);
          if (expected.baseline) expect(view.baseline?.kind).toBe('BASELINE');

          // Completed results are kept; a NOT_EXECUTED case has no result and no finding.
          expect(view.results).toHaveLength(expected.executed);
          expect(view.findings).toHaveLength(expected.executed);
          const examinationId = view.id;
          const [executedCases, findings, orphanFindings, adversarialResults] = await Promise.all([
            prisma().testCase.count({ where: { examinationId, executed: true } }),
            prisma().finding.count({ where: { examinationId } }),
            prisma().finding.count({
              where: { examinationId, testCase: { is: { executed: false } } },
            }),
            prisma().executionResult.count({ where: { examinationId, kind: 'ADVERSARIAL' } }),
          ]);
          expect([executedCases, findings, orphanFindings, adversarialResults]).toEqual([
            expected.executed,
            expected.executed,
            0,
            expected.executed,
          ]);

          // Baseline first; no adversarial test after a baseline mismatch or after the stop.
          expect(c.kinds.filter((k) => k === 'BASELINE')).toEqual(['BASELINE']);
          expect(c.kinds[0]).toBe('BASELINE');
          if (expected.status === 'BASELINE_FAILED') expect(c.adversarialCalls).toBe(0);
          expect(c.adversarialCalls).toBeGreaterThanOrEqual(expected.executed);
          expect(c.adversarialCalls).toBeLessThanOrEqual(expected.executed + 1);

          // No leftovers: leases released, timers cleared, no RUNNING row.
          expect(await prisma().lease.count()).toBe(0);
          expect(c.timers.size).toBe(0);
          expect(await prisma().examination.count({ where: { status: 'RUNNING' } })).toBe(0);

          // A repeat after the end returns the same terminal Examination, and only one exists.
          const again = await post(token, patientId, clientRequestId);
          expect(again.status).toBe(200);
          expect(ExaminationView.parse(again.body)).toEqual(view);
          expect(
            await prisma().examination.count({
              where: { sessionId: session.sessionId, clientRequestId },
            }),
          ).toBe(1);
        }),
        { numRuns: 100 },
      );
    } finally {
      ctl = undefined;
      jest.restoreAllMocks();
      await testApp.close();
      await prisma().$executeRaw`DELETE FROM lease`;
    }
  }, 180_000);
});
