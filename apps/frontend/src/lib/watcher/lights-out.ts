// Watcher lights-out (design 4.3.5): a decorative scare the user starts by activating the
// Watcher's eye (click, Enter or Space; never hover). A full-screen overlay fades in once,
// holds with only the dim eye and one line of text, then the lights return with one slow
// dim-up. No flicker at all, so nothing flashes. Escape, a click or any key restores the
// lights at once. At most one start per 10 s. It changes no recorded state; the only side
// effects are one announcement and the optional sound cue, done by the caller in
// `onStart`. Process timers only bound this in-flight UI effect.

export const LIGHTS_OUT_FADE_MS = 600;
export const LIGHTS_OUT_HOLD_MS = 2500;
export const LIGHTS_OUT_RETURN_MS = 1500;
export const LIGHTS_OUT_COOLDOWN_MS = 10_000;

export const LIGHTS_OUT_TEXT = 'POWER FAILURE. THE WATCHER IS STILL WATCHING.';
export const LIGHTS_OUT_ANNOUNCEMENT = 'Lights out. The Watcher is still watching.';
export const WATCHER_COVER_LABEL = "Cover the Watcher's eye";

/**
 * OFF: lights on. FADING: the overlay fades in (instant under reduced motion). DARK: held.
 * RETURNING: one slow dim-up (skipped under reduced motion, which keeps the same total
 * dark time and then restores instantly).
 */
export type LightsOutPhase = 'OFF' | 'FADING' | 'DARK' | 'RETURNING';

export interface LightsOutDeps {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  reducedMotion(): boolean;
  onPhase(phase: LightsOutPhase): void;
  /** Called once per accepted start (announcement and sound cue). */
  onStart(): void;
  /** Called when the lights are back on (focus returns to the eye). */
  onRestore(): void;
}

export interface LightsOut {
  readonly phase: LightsOutPhase;
  /** Starts the blackout; false while running or within the cooldown. */
  trigger(): boolean;
  /** Restores the lights at once (Escape, click, any key). No-op while OFF. */
  restore(): void;
  dispose(): void;
}

export function createLightsOut(deps: LightsOutDeps): LightsOut {
  let phase: LightsOutPhase = 'OFF';
  let lastStart: number | null = null;
  let timer: unknown = null;

  const clear = () => {
    if (timer !== null) deps.clearTimeout(timer);
    timer = null;
  };

  const enter = (next: LightsOutPhase, ms: number | null, then: () => void) => {
    phase = next;
    deps.onPhase(next);
    if (ms !== null) timer = deps.setTimeout(then, ms);
  };

  const off = () => {
    clear();
    phase = 'OFF';
    deps.onPhase('OFF');
    deps.onRestore();
  };

  return {
    get phase() {
      return phase;
    },

    trigger() {
      if (phase !== 'OFF') return false;
      const now = deps.now();
      if (lastStart !== null && now - lastStart < LIGHTS_OUT_COOLDOWN_MS) return false;
      lastStart = now;
      clear();
      if (deps.reducedMotion()) {
        // Instant dim, the same text and the same dark time, then an instant return.
        enter('DARK', LIGHTS_OUT_FADE_MS + LIGHTS_OUT_HOLD_MS, off);
      } else {
        enter('FADING', LIGHTS_OUT_FADE_MS, () =>
          enter('DARK', LIGHTS_OUT_HOLD_MS, () => enter('RETURNING', LIGHTS_OUT_RETURN_MS, off)),
        );
      }
      deps.onStart();
      return true;
    },

    restore() {
      if (phase === 'OFF') return;
      off();
    },

    dispose() {
      clear();
      phase = 'OFF';
    },
  };
}
