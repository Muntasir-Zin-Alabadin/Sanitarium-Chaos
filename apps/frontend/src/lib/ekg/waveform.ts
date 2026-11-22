// Pure layout helpers of the bedside EKG (design 4.3.5.1). The trace itself comes from the
// beat strip (`beat-strip.ts`, `trace-path.ts`) over recorded results only.

/** Viewbox size per variant. The SVG scales to 100% width; strokes do not scale. */
export const EKG_VIEWBOX = {
  mini: { width: 200, height: 48 },
  large: { width: 600, height: 140 },
} as const;

export type EkgVariant = keyof typeof EKG_VIEWBOX;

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
