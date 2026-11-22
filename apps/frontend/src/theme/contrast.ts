// WCAG 2.x contrast helpers used by the Stage_Color_Sets contrast test
// (design 4.3.6, Req 28.1, 28.8, 28.9).

export type Rgb = readonly [r: number, g: number, b: number];

/** Parses a `#RRGGBB` color into 0-255 channels. */
export function parseHex(hex: string): Rgb {
  const digits = /^#([0-9a-fA-F]{6})$/.exec(hex)?.[1];
  if (digits === undefined) throw new Error(`Expected #RRGGBB, got ${hex}`);
  const value = parseInt(digits, 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** Formats 0-255 channels (rounded) as `#RRGGBB`. */
export function toHex(rgb: Rgb): string {
  return `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** sRGB interpolation from `a` (t = 0) to `b` (t = 1), as a CSS crossfade renders it. */
export function mixHex(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  const mix = (x: number, y: number): number => x + (y - x) * t;
  return toHex([mix(ca[0], cb[0]), mix(ca[1], cb[1]), mix(ca[2], cb[2])]);
}

/** WCAG 2.x relative luminance of a `#RRGGBB` color. */
export function relativeLuminance(hex: string): number {
  const channel = (v: number): number => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = parseHex(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.x contrast ratio, from 1 to 21, independent of argument order. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** True when every channel of `a` is at or below the same channel of `b`. */
export function componentwiseAtOrBelow(a: string, b: string): boolean {
  const ca = parseHex(a);
  const cb = parseHex(b);
  return ca[0] <= cb[0] && ca[1] <= cb[1] && ca[2] <= cb[2];
}
