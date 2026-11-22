'use client';

import { useEffect, type RefObject } from 'react';

// One requestAnimationFrame loop per bedside monitor (design 4.3.5.1, Req 29.11). It writes
// the two clip rectangles and the pen dot through refs, so React does not re-render per
// frame. Paused while the document is hidden, cancelled on unmount.

/** Share of the width erased ahead of the pen. */
export const ERASE_GAP = 0.06;

export interface PenFrame {
  readonly penX: number;
  /** Current pass: [0, penX]. */
  readonly currentWidth: number;
  /** Previous pass: [penX + gap, width]. */
  readonly previousX: number;
  readonly previousWidth: number;
}

/** Clip geometry at `elapsedMs` since the loop start. */
export function penFrame(elapsedMs: number, loopMs: number, width: number): PenFrame {
  const phase = loopMs > 0 ? ((elapsedMs % loopMs) + loopMs) % loopMs : 0;
  const penX = loopMs > 0 ? (phase / loopMs) * width : 0;
  const previousX = Math.min(width, penX + ERASE_GAP * width);
  return { penX, currentWidth: penX, previousX, previousWidth: width - previousX };
}

export interface PenLoopRefs {
  readonly current: RefObject<SVGRectElement | null>;
  readonly previous: RefObject<SVGRectElement | null>;
  readonly pen: RefObject<SVGCircleElement | null>;
}

export interface PenLoopOptions {
  readonly enabled: boolean;
  readonly loopMs: number;
  readonly width: number;
  /** Pen dot height at a given x. */
  readonly yAt: (x: number) => number;
  /** `performance.now()` time of the loop start; the mount time when omitted. */
  readonly loopStart?: number | undefined;
}

export function usePenLoop(options: PenLoopOptions, refs: PenLoopRefs): void {
  const { enabled, loopMs, width, yAt, loopStart } = options;
  const { current, previous, pen } = refs;

  useEffect(() => {
    if (!enabled || loopMs <= 0) return undefined;
    const start = loopStart ?? performance.now();
    let frame: number | null = null;

    const draw = (now: number) => {
      const f = penFrame(now - start, loopMs, width);
      current.current?.setAttribute('width', String(f.currentWidth));
      previous.current?.setAttribute('x', String(f.previousX));
      previous.current?.setAttribute('width', String(f.previousWidth));
      pen.current?.setAttribute('cx', String(f.penX));
      pen.current?.setAttribute('cy', String(yAt(f.penX)));
      frame = requestAnimationFrame(draw);
    };
    const stop = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else if (frame === null) frame = requestAnimationFrame(draw);
    };

    if (!document.hidden) frame = requestAnimationFrame(draw);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, loopMs, width, yAt, loopStart, current, previous, pen]);
}
