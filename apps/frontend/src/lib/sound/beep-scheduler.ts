import { beatMarks, type BeatStrip } from '@/lib/ekg/beat-strip';
import type { SoundEvent } from './engine';

// Beep scheduler (design 4.3.7, Req 27.28a, 28.11). A 50 ms process timer (in-flight UI
// work, never persisted state) schedules every beat of the open Room's large trace that
// falls in the next 200 ms, mapping each rhythm-clock time (`performance.now()` ms, the
// pen loop's clock) to the audio clock. Skipped while the document is hidden. Beeps follow
// the display rhythm whether the trace is animated or static; FLATLINE and IDLE have no
// beats, so they produce none.

export const SCHEDULER_TICK_MS = 50;
export const LOOKAHEAD_MS = 200;

export interface BeepSchedulerDeps {
  /** Rhythm clock, ms (`performance.now()`). */
  now(): number;
  /** Audio clock, seconds; null while no running context exists. */
  audioTime(): number | null;
  isHidden(): boolean;
  play(event: SoundEvent): boolean;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface BeepScheduler {
  /** The open Room's large trace and its loop start; null clears it. */
  setTrace(strip: BeatStrip | null, loopStart: number): void;
  start(): void;
  /** Stops the timer and forgets scheduled beats (mute, deactivation, unmount). */
  stop(): void;
  /** One timer tick (exposed for tests). */
  tick(): void;
}

export function createBeepScheduler(deps: BeepSchedulerDeps): BeepScheduler {
  let strip: BeatStrip | null = null;
  let loopStart = 0;
  let lastScheduled = -Infinity;
  let timer: unknown = null;

  const tick = () => {
    if (strip === null || strip.loopMs <= 0 || deps.isHidden()) return;
    if (strip.rhythm !== 'REGULAR_60' && strip.rhythm !== 'IRREGULAR_110') return;
    const audioNow = deps.audioTime();
    if (audioNow === null) return;
    const now = deps.now();
    const horizon = now + LOOKAHEAD_MS;
    const loopMs = strip.loopMs;
    for (let k = Math.floor((now - loopStart) / loopMs); loopStart + k * loopMs < horizon; k += 1) {
      for (const mark of beatMarks(strip, loopStart + k * loopMs)) {
        if (mark.time < now || mark.time >= horizon || mark.time <= lastScheduled) continue;
        lastScheduled = mark.time;
        deps.play({
          kind: 'beat',
          template: mark.template,
          at: audioNow + (mark.time - now) / 1000,
        });
      }
    }
  };

  return {
    setTrace(next, start) {
      strip = next;
      loopStart = start;
      lastScheduled = -Infinity;
    },
    start() {
      if (timer !== null) return;
      lastScheduled = -Infinity;
      tick();
      timer = deps.setInterval(tick, SCHEDULER_TICK_MS);
    },
    stop() {
      if (timer !== null) deps.clearInterval(timer);
      timer = null;
      lastScheduled = -Infinity;
    },
    tick,
  };
}
