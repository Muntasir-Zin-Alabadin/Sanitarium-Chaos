import type { EkgPoint } from '@sanitarium/contracts';

// Pure drawing helpers for the EKG monitor (design 4.3.5). The points come from
// `deriveEkgState(...).waveform` (recorded results only); nothing here adds activity.

/** Viewbox size per variant. The SVG scales to 100% width; strokes do not scale. */
export const EKG_VIEWBOX = {
  mini: { width: 200, height: 48 },
  large: { width: 600, height: 140 },
} as const;

export type EkgVariant = keyof typeof EKG_VIEWBOX;

/** Share of half the height that an amplitude of 1 (a 2xx pulse) reaches. */
const DEFLECTION = 0.8;

const round = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * SVG path data for the points: one equal-width segment per recorded result. A 2xx pulse is
 * a spike with a small undershoot, a 4xx notch a small dip, a 5xx (and 1xx/3xx) a flat line.
 * Returns '' for no points, so an IDLE monitor draws no line at all.
 */
export function waveformPath(points: readonly EkgPoint[], width: number, height: number): string {
  if (points.length === 0) return '';
  const mid = height / 2;
  const scale = (height / 2) * DEFLECTION;
  const step = width / points.length;
  const parts = [`M0 ${round(mid)}`];
  points.forEach((point, i) => {
    const x0 = i * step;
    const at = (f: number, y: number) => parts.push(`L${round(x0 + f * step)} ${round(y)}`);
    if (point.amplitude !== 0) {
      const peak = mid - point.amplitude * scale;
      at(0.35, mid);
      at(0.45, peak);
      if (point.amplitude > 0) at(0.55, mid + 0.25 * scale);
      at(point.amplitude > 0 ? 0.62 : 0.55, mid);
    }
    at(1, mid);
  });
  return parts.join(' ');
}

/** Grid line positions (decorative): every `cell` units across and down. */
export function gridLines(
  width: number,
  height: number,
  cell: number,
): {
  x: number[];
  y: number[];
} {
  const x: number[] = [];
  const y: number[] = [];
  for (let v = cell; v < width; v += cell) x.push(v);
  for (let v = cell; v < height; v += cell) y.push(v);
  return { x, y };
}

/** Short Patient name for the text alternative: "Ledger / Transfer" gives "Ledger". */
export function patientShortName(label: string): string {
  const first = label.split('/')[0]?.trim() ?? '';
  return first === '' ? label.trim() : first;
}
