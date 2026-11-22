// Manual clock for process timers (testing steering: fake clock only for process timers;
// lease expiry stays database time). Implements the RunTimers port of ExaminationRun.
import type { RunTimers } from './examination-run';

interface Pending {
  readonly at: number;
  readonly seq: number;
  readonly callback: () => void;
}

export class ManualTimers implements RunTimers {
  private clock = 0;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();

  setTimeout(callback: () => void, ms: number): unknown {
    this.seq += 1;
    this.pending.set(this.seq, { at: this.clock + Math.max(0, ms), seq: this.seq, callback });
    return this.seq;
  }

  clearTimeout(handle: unknown): void {
    this.pending.delete(handle as number);
  }

  now(): number {
    return this.clock;
  }

  /** Current manual clock time in ms (starts at 0). */
  get time(): number {
    return this.clock;
  }

  /** Number of armed timers. */
  get size(): number {
    return this.pending.size;
  }

  /** Delays (from now) of the armed timers, ascending. */
  get delays(): number[] {
    return [...this.pending.values()].map((p) => p.at - this.clock).sort((a, b) => a - b);
  }

  /** Moves the clock forward by `ms`, firing due timers in order (including new ones). */
  advance(ms: number): void {
    const target = this.clock + ms;
    for (;;) {
      let next: Pending | undefined;
      for (const p of this.pending.values()) {
        if (
          p.at <= target &&
          (next === undefined || p.at < next.at || (p.at === next.at && p.seq < next.seq))
        ) {
          next = p;
        }
      }
      if (next === undefined) break;
      this.pending.delete(next.seq);
      this.clock = next.at;
      next.callback();
    }
    this.clock = target;
  }
}
