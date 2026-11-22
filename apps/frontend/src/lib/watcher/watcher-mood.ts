import type { EkgState } from '@sanitarium/contracts';

// Watcher eye (design 4.3.5, Req 27.3, 28.3, 28.5). Decorative only: the mood is derived
// from the EKG_State of the open Room and from whether the Autopsy panel is on screen. It
// never states a fact of its own; the text alternative carries the Patient state.

export type WatcherMood = 'OPEN' | 'NARROW' | 'RELAXED' | 'CLOSED';

/**
 * Mood in priority order: CLOSED while the Autopsy panel is open on screen, NARROW on
 * FLATLINE, RELAXED on RECOVERED, otherwise OPEN.
 */
export function watcherMood(state: EkgState | null, autopsyOpen: boolean): WatcherMood {
  if (autopsyOpen) return 'CLOSED';
  if (state === 'FLATLINE') return 'NARROW';
  if (state === 'RECOVERED') return 'RELAXED';
  return 'OPEN';
}

export interface WatcherShape {
  /** Vertical lid opening, 0 (closed) to 1 (wide open). */
  readonly aperture: number;
  /** Pupil radius in viewbox units. */
  readonly pupil: number;
  /** Largest pupil offset from the eye center in viewbox units. */
  readonly reach: number;
}

export const WATCHER_SHAPE: Readonly<Record<WatcherMood, WatcherShape>> = {
  OPEN: { aperture: 1, pupil: 7, reach: 9 },
  NARROW: { aperture: 0.35, pupil: 5, reach: 9 },
  RELAXED: { aperture: 0.7, pupil: 8, reach: 5 },
  CLOSED: { aperture: 0, pupil: 0, reach: 0 },
};

/** Pointer distance in CSS pixels at which the pupil reaches its full offset. */
export const WATCHER_FULL_REACH_PX = 240;

/**
 * Pupil offset toward a pointer at (dx, dy) CSS pixels from the eye center, clamped to a
 * circle of radius `reach`. Total: non-finite input gives the center.
 */
export function pupilOffset(dx: number, dy: number, reach: number): { x: number; y: number } {
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || distance === 0 || reach <= 0) return { x: 0, y: 0 };
  const length = Math.min(reach, (distance / WATCHER_FULL_REACH_PX) * reach);
  return { x: (dx / distance) * length, y: (dy / distance) * length };
}
