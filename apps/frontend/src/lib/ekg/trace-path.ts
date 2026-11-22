import type { BeatSlot, BeatTemplate } from './beat-strip';

// Pure geometry of the bedside pen trace (design 4.3.5.1 template table). Each slot is drawn
// in a width proportional to its duration; amplitudes are in units of half the trace height.

/** Template outline as (share of slot, amplitude) vertices, starting and ending at baseline. */
export const TEMPLATE_VERTICES: Readonly<
  Record<BeatTemplate, readonly (readonly [number, number])[]>
> = {
  NORMAL: [
    [0, 0],
    [0.15, 0],
    [0.2, 0.12],
    [0.25, 0],
    [0.38, -0.1],
    [0.42, 1],
    [0.46, -0.25],
    [0.5, 0],
    [0.62, 0],
    [0.685, 0.25],
    [0.75, 0],
    [1, 0],
  ],
  WEAK: [
    [0, 0],
    [0.4, 0],
    [0.45, 0.35],
    [0.5, 0],
    [0.65, 0],
    [0.715, -0.15],
    [0.78, 0],
    [1, 0],
  ],
  FLAT: [
    [0, 0],
    [1, 0],
  ],
  PAUSE: [
    [0, 0],
    [1, 0],
  ],
};

/** Share of half the height an amplitude of 1 reaches, so the R peak stays inside the glass. */
const DEFLECTION = 0.8;

export interface TracePoint {
  readonly x: number;
  readonly y: number;
}

const round = (n: number): number => Math.round(n * 100) / 100;

/** Vertices of the whole loop, x from 0 to `width`. Empty for no slots. */
export function tracePoints(
  slots: readonly BeatSlot[],
  width: number,
  height: number,
): TracePoint[] {
  const loopMs = slots.reduce((sum, s) => sum + s.durationMs, 0);
  if (slots.length === 0 || loopMs <= 0) return [];
  const mid = height / 2;
  const scale = (height / 2) * DEFLECTION;
  const points: TracePoint[] = [];
  let start = 0;
  for (const slot of slots) {
    const span = (slot.durationMs / loopMs) * width;
    for (const [f, a] of TEMPLATE_VERTICES[slot.template]) {
      const point = { x: round(start + f * span), y: round(mid - a * scale) };
      const last = points.at(-1);
      if (last === undefined || last.x !== point.x || last.y !== point.y) points.push(point);
    }
    start += span;
  }
  return points;
}

/** SVG path data for the vertices; '' for none. */
export function pathData(points: readonly TracePoint[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
}

/** Trace height at `x` by linear interpolation (the pen dot follows the line). */
export function yAt(points: readonly TracePoint[], x: number): number {
  if (points.length === 0) return 0;
  const first = points[0]!;
  if (x <= first.x) return first.y;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (x <= b.x) return b.x === a.x ? b.y : a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
  }
  return points.at(-1)!.y;
}
