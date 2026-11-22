// One-at-a-time announcer for the page's single polite live region (design 4.3.9.4,
// Req 27.27, 28.10). EKG_State and Decay_Stage changes, the alarm text and new mandatory
// notices are pushed here; each message stays in the region for at least `holdMs` before
// the next queued message replaces it, so screen readers get each one in order.

/** Minimum time one message stays in the live region before the next one is written. */
export const ANNOUNCER_HOLD_MS = 700;

export interface AnnouncerTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface Announcer {
  /** Queues a message; written at once when the region is idle. Empty text is ignored. */
  push(message: string): void;
  /** Stops the timer and drops queued messages. */
  dispose(): void;
}

const defaultTimers: AnnouncerTimers = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** `write` receives each message in push order, one at a time. */
export function createAnnouncer(
  write: (message: string) => void,
  options: { holdMs?: number; timers?: AnnouncerTimers } = {},
): Announcer {
  const holdMs = options.holdMs ?? ANNOUNCER_HOLD_MS;
  const timers = options.timers ?? defaultTimers;
  const queue: string[] = [];
  let timer: unknown = null;
  let disposed = false;

  const next = () => {
    timer = null;
    const message = queue.shift();
    if (message === undefined || disposed) return;
    write(message);
    timer = timers.setTimeout(next, holdMs);
  };

  return {
    push(message) {
      if (disposed || message.trim() === '') return;
      queue.push(message);
      if (timer === null) next();
    },
    dispose() {
      disposed = true;
      queue.length = 0;
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
    },
  };
}
