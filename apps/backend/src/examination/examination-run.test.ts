// Unit tests of the ExaminationRun timers (design 3.13; Req 7.7, 11.9, 38.12, 38.14) with a
// manual clock. The lease port here is an in-memory stand-in for timing only; the SQL of
// renew and release is tested against PostgreSQL in test/integration.
import type { LeaseHandle } from '../lease/lease.service';
import { ManualTimers } from './manual-timers.fixture';
import {
  DeadlineError,
  ExaminationRun,
  LeaseLostError,
  type RunLeases,
  type RunTimings,
} from './examination-run';

const TIMINGS: RunTimings = {
  examMaxMs: 90_000,
  jobMaxMs: 60_000,
  renewIntervalMs: 30_000,
  renewTimeoutMs: 10_000,
  finalizeGraceMs: 5_000,
};

const handle = (id: string, kind: LeaseHandle['kind']): LeaseHandle => ({
  id,
  kind,
  ownerToken: 'a'.repeat(32),
  expiresAt: new Date(0),
});

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Advances the manual clock in 1 s steps and lets pending promises (renewals) settle
 * between steps, as they would while the process clock moves.
 */
async function advanceBy(timers: ManualTimers, ms: number): Promise<void> {
  let left = ms;
  while (left > 0) {
    const step = Math.min(1000, left);
    timers.advance(step);
    left -= step;
    await flush();
  }
}

interface Harness {
  readonly timers: ManualTimers;
  readonly run: ExaminationRun;
  readonly renewed: string[];
  readonly released: string[];
  readonly warnings: unknown[];
  renewWith: (lease: LeaseHandle) => Promise<LeaseHandle | null>;
}

function harness(): Harness {
  const timers = new ManualTimers();
  const h = {
    timers,
    renewed: [] as string[],
    released: [] as string[],
    warnings: [] as unknown[],
    renewWith: (lease: LeaseHandle): Promise<LeaseHandle | null> => Promise.resolve(lease),
  } as Harness & { run?: ExaminationRun };
  const leases: RunLeases = {
    renew: (lease) => {
      h.renewed.push(lease.id);
      return h.renewWith(lease);
    },
    release: (lease) => {
      h.released.push(lease.id);
      return Promise.resolve(true);
    },
  };
  const run = new ExaminationRun(
    { leases, timers, timings: TIMINGS, logger: { warn: (obj: unknown) => h.warnings.push(obj) } },
    handle('exam', 'EXAMINATION'),
  );
  return Object.assign(h, { run });
}

describe('ExaminationRun', () => {
  it('aborts with DeadlineError(EXAMINATION) exactly at EXAM_MAX_MS', async () => {
    const h = harness();
    await advanceBy(h.timers, TIMINGS.examMaxMs - 1);
    expect(h.run.signal.aborted).toBe(false);
    h.timers.advance(1);
    expect(h.run.signal.aborted).toBe(true);
    expect(h.run.signal.reason).toBeInstanceOf(DeadlineError);
    expect((h.run.signal.reason as DeadlineError).scope).toBe('EXAMINATION');
    await h.run.dispose();
  });

  it('arms JOB_MAX_MS from the moment the job lease is added', async () => {
    const h = harness();
    await advanceBy(h.timers, 20_000);
    h.run.addJobLease(handle('job', 'JOB'));
    await advanceBy(h.timers, TIMINGS.jobMaxMs - 1);
    expect(h.run.signal.aborted).toBe(false);
    h.timers.advance(1);
    expect((h.run.signal.reason as DeadlineError).scope).toBe('JOB');
    await h.run.dispose();
  });

  it('renews every held lease each interval and keeps running', async () => {
    const h = harness();
    await advanceBy(h.timers, TIMINGS.renewIntervalMs);
    h.run.addJobLease(handle('job', 'JOB'));
    await advanceBy(h.timers, TIMINGS.renewIntervalMs);
    expect(h.renewed).toEqual(['exam', 'exam', 'job']);
    expect(h.run.signal.aborted).toBe(false);
    await h.run.dispose();
  });

  it('aborts with LeaseLostError when a renewal returns zero rows', async () => {
    const h = harness();
    h.renewWith = () => Promise.resolve(null);
    await advanceBy(h.timers, TIMINGS.renewIntervalMs);
    expect(h.run.signal.reason).toBeInstanceOf(LeaseLostError);
    // Only id and kind are logged, never the owner token.
    expect(JSON.stringify(h.warnings)).not.toContain('a'.repeat(32));
    expect(h.warnings).toContainEqual({ leaseId: 'exam', kind: 'EXAMINATION' });
    await h.run.dispose();
  });

  it('aborts with LeaseLostError when a renewal fails or exceeds LEASE_RENEW_TIMEOUT_MS', async () => {
    const failing = harness();
    failing.renewWith = () => Promise.reject(new Error('connection lost'));
    await advanceBy(failing.timers, TIMINGS.renewIntervalMs);
    expect(failing.run.signal.reason).toBeInstanceOf(LeaseLostError);
    await failing.run.dispose();

    const hanging = harness();
    hanging.renewWith = () => new Promise<LeaseHandle | null>(() => undefined);
    await advanceBy(hanging.timers, TIMINGS.renewIntervalMs + TIMINGS.renewTimeoutMs - 1);
    expect(hanging.run.signal.aborted).toBe(false);
    await advanceBy(hanging.timers, 1);
    expect(hanging.run.signal.reason).toBeInstanceOf(LeaseLostError);
    await hanging.run.dispose();
  });

  it('race rejects with the abort reason while the work is still pending', async () => {
    const h = harness();
    const pending = h.run.race(new Promise<number>(() => undefined));
    pending.catch(() => undefined); // asserted below
    await advanceBy(h.timers, TIMINGS.examMaxMs);
    await expect(pending).rejects.toBeInstanceOf(DeadlineError);
    await expect(h.run.race(Promise.resolve(1))).rejects.toBeInstanceOf(DeadlineError);
    await h.run.dispose();
  });

  it('withinGrace resolves false after FINALIZE_GRACE_MS and true when the work ends first', async () => {
    const h = harness();
    await expect(h.run.withinGrace(Promise.resolve())).resolves.toBe(true);
    const late = h.run.withinGrace(new Promise(() => undefined));
    h.timers.advance(TIMINGS.finalizeGraceMs);
    await expect(late).resolves.toBe(false);
    await h.run.dispose();
  });

  it('dispose clears every timer and releases the job lease, then the Examination lease', async () => {
    const h = harness();
    h.run.addJobLease(handle('job', 'JOB'));
    expect(h.timers.size).toBeGreaterThan(0);
    await h.run.dispose();
    expect(h.timers.size).toBe(0);
    expect(h.released).toEqual(['job', 'exam']);
    // Idempotent.
    await h.run.dispose();
    expect(h.released).toEqual(['job', 'exam']);
  });
});
