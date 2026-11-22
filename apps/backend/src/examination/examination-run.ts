// ExaminationRun: the per-run controller of one Examination request (design 3.11, 3.13;
// Req 7.7, 11.9, 11.10, 38.10, 38.12, 38.14).
//
// It owns the process timers of one in-flight run and nothing persisted:
// - one AbortController per run;
// - the EXAM_MAX_MS deadline, armed when the run is created (right after the Examination
//   lease is acquired), and the JOB_MAX_MS sub-deadline, armed when the job lease is added.
//   Either aborts the run with DeadlineError;
// - a self-rescheduling renewal ticker (LEASE_RENEW_INTERVAL_MS). Each tick renews every
//   held lease, raced against LEASE_RENEW_TIMEOUT_MS. A failure, zero rows or a timeout
//   aborts the run with LeaseLostError;
// - `dispose()` clears every timer and releases every held lease with its owner token.
//
// Persisted expiry is never decided here: lease expiry is database time (LeaseService).
// Timers come from the RunTimers port, so tests can drive them with a manual clock while
// the leases stay in the database. Logs carry only the lease id and kind, never the owner
// token.
import type { Logger } from 'pino';

import type { LeaseHandle, LeaseService } from '../lease/lease.service';

/** The run reached EXAM_MAX_MS (scope EXAMINATION) or JOB_MAX_MS (scope JOB). */
export class DeadlineError extends Error {
  constructor(readonly scope: 'EXAMINATION' | 'JOB') {
    super(`${scope === 'EXAMINATION' ? 'Examination' : 'job'} deadline reached`);
    this.name = 'DeadlineError';
  }
}

/** A lease renewal failed, returned zero rows or timed out (Req 38.14). */
export class LeaseLostError extends Error {
  constructor() {
    super('lease lost');
    this.name = 'LeaseLostError';
  }
}

/** Process timer port. Production uses the Node timers; tests pass a manual clock. */
export interface RunTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** Monotonic process time in ms, for the in-flight budget only (never persisted). */
  now(): number;
}

export const RUN_TIMERS = Symbol.for('sanitarium.RunTimers');

export const SYSTEM_TIMERS: RunTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
  now: () => performance.now(),
};

export interface RunTimings {
  readonly examMaxMs: number;
  readonly jobMaxMs: number;
  readonly renewIntervalMs: number;
  readonly renewTimeoutMs: number;
  readonly finalizeGraceMs: number;
}

export type RunLeases = Pick<LeaseService, 'renew' | 'release'>;

export interface RunDeps {
  readonly leases: RunLeases;
  readonly timers: RunTimers;
  readonly timings: RunTimings;
  readonly logger: Pick<Logger, 'warn'>;
}

/** Log fields of a lease: id and kind only (the owner token is a secret). */
function leaseRef(lease: LeaseHandle): { leaseId: string; kind: string } {
  return { leaseId: lease.id, kind: lease.kind };
}

export class ExaminationRun {
  private readonly controller = new AbortController();
  private readonly held: LeaseHandle[];
  private readonly timers = new Set<unknown>();
  private disposed = false;
  private readonly deadlineAt: number;

  constructor(
    private readonly deps: RunDeps,
    examinationLease: LeaseHandle,
  ) {
    this.held = [examinationLease];
    this.deadlineAt = deps.timers.now() + deps.timings.examMaxMs;
    this.arm(deps.timings.examMaxMs, () => this.abort(new DeadlineError('EXAMINATION')));
    this.scheduleRenewal();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Milliseconds left until EXAM_MAX_MS (design 3.7.4 `remaining()`); never below 0. */
  remainingMs(): number {
    return Math.max(0, this.deadlineAt - this.deps.timers.now());
  }

  /** Leases currently held (read-only copies of the handles). */
  get leases(): readonly LeaseHandle[] {
    return [...this.held];
  }

  /** Adds the job lease: renewed by the same ticker, bounded by JOB_MAX_MS. */
  addJobLease(job: LeaseHandle): void {
    this.held.push(job);
    this.arm(this.deps.timings.jobMaxMs, () => this.abort(new DeadlineError('JOB')));
  }

  /** Rejects with the abort reason as soon as the run is aborted; otherwise settles as `work`. */
  race<T>(work: Promise<T>): Promise<T> {
    const signal = this.controller.signal;
    if (signal.aborted) {
      work.catch(() => undefined); // abandoned; its outcome is not used
      return Promise.reject(signal.reason as Error);
    }
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        work.catch(() => undefined);
        reject(signal.reason as Error);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      work.then(
        (value) => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(error as Error);
        },
      );
    });
  }

  /**
   * Waits for `work` at most FINALIZE_GRACE_MS. Returns false when the grace ran out (the
   * Examination may stay RUNNING; lazy interruption marks it once the lease is gone).
   */
  withinGrace(work: Promise<unknown>): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = this.deps.timers.setTimeout(() => {
        this.timers.delete(timer);
        resolve(false);
      }, this.deps.timings.finalizeGraceMs);
      this.timers.add(timer);
      work.then(
        () => {
          this.clear(timer);
          resolve(true);
        },
        () => {
          this.clear(timer);
          resolve(false);
        },
      );
    });
  }

  /** Clears every timer and releases every held lease with its owner token (Req 38.10). */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    for (const timer of this.timers) this.deps.timers.clearTimeout(timer);
    this.timers.clear();
    // Job first, then the Examination lease.
    for (const lease of [...this.held].reverse()) {
      try {
        await this.deps.leases.release(lease);
      } catch (error) {
        // The lease expires by database time anyway.
        this.deps.logger.warn(
          { ...leaseRef(lease), errorName: error instanceof Error ? error.name : typeof error },
          'lease release failed',
        );
      }
    }
  }

  private abort(reason: Error): void {
    if (!this.controller.signal.aborted) this.controller.abort(reason);
  }

  private arm(ms: number, callback: () => void): unknown {
    const timer = this.deps.timers.setTimeout(() => {
      this.timers.delete(timer);
      callback();
    }, ms);
    this.timers.add(timer);
    return timer;
  }

  private clear(timer: unknown): void {
    if (this.timers.delete(timer)) this.deps.timers.clearTimeout(timer);
  }

  private scheduleRenewal(): void {
    if (this.disposed || this.controller.signal.aborted) return;
    this.arm(this.deps.timings.renewIntervalMs, () => {
      void this.tick();
    });
  }

  /** One renewal tick: every held lease, raced against LEASE_RENEW_TIMEOUT_MS. */
  private async tick(): Promise<void> {
    if (this.disposed || this.controller.signal.aborted) return;
    const leases = [...this.held];
    const renewed = await new Promise<(LeaseHandle | null)[] | null>((resolve) => {
      const timeout = this.arm(this.deps.timings.renewTimeoutMs, () => resolve(null));
      Promise.all(leases.map((lease) => this.deps.leases.renew(lease))).then(
        (handles) => {
          this.clear(timeout);
          resolve(handles);
        },
        () => {
          this.clear(timeout);
          resolve(null);
        },
      );
    });
    if (this.disposed) return;
    if (renewed === null || renewed.some((handle) => handle === null)) {
      const lost = renewed === null ? leases : leases.filter((_, i) => renewed[i] === null);
      for (const lease of lost) this.deps.logger.warn(leaseRef(lease), 'lease renewal failed');
      this.abort(new LeaseLostError());
      return;
    }
    for (const handle of renewed) {
      if (handle === null) continue;
      const index = this.held.findIndex((lease) => lease.id === handle.id);
      if (index >= 0) this.held[index] = handle;
    }
    this.scheduleRenewal();
  }
}
